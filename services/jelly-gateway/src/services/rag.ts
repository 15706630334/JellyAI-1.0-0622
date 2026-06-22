import { randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { PoolClient } from 'pg'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'
import { config } from '../config.js'
import { query, transaction } from '../db.js'
import { createRequestMetadata, releaseCredits, reserveCredits, settleCredits, type PricingRow, type RequestMetadata, type Usage } from '../billing.js'
import { decryptSecret } from '../security.js'

const allowedExtensions = new Set(['.txt', '.md', '.pdf', '.docx'])
const chunkSize = 600
const chunkOverlap = 100
const defaultTopK = 5
const defaultMinScore = 0.2
let vectorSupportCache: boolean | null = null

const knowledgeModules = [
  {
    key: 'quote',
    keywords: ['报价', '价格', '费用', '运费', '成本', '多少钱', '仓库', '亚马逊', 'fba', 'kg', '公斤', '计费'],
  },
  {
    key: 'route-cargo',
    keywords: ['航线', '货运', '运输', '海运', '空运', '陆运', '铁运', '时效', '派送', '渠道', '路线', '发货', '到港'],
  },
  {
    key: 'sales-script',
    keywords: ['话术', '说服', '沟通', '营销', '销售', '客户怎么说', '怎么回复', '异议', '转化', '跟进'],
  },
  {
    key: 'customs-policy',
    keywords: ['海关', '政策', '关税', '税', '清关', '申报', '查验', '报关', '英国', '美国', '欧盟'],
  },
  {
    key: 'customer-feedback',
    keywords: ['反馈', '常见问题', 'faq', '客户问', '满意度', '评价', '案例', '复盘'],
  },
  {
    key: 'risk-dangerous',
    keywords: ['危险品', '风险', '违禁', '敏感货', '电池', '液体', '粉末', '退款', '投诉', '赔偿', '扣关'],
  },
] as const

function normalizeModuleKeys(values?: string[]): string[] {
  const known = new Set(['general', ...knowledgeModules.map(module => module.key)])
  return Array.from(new Set((values || []).map(value => String(value).trim()).filter(value => known.has(value))))
}

export function classifyKnowledgeModules(question: string): string[] {
  const text = question.toLowerCase()
  const scored = knowledgeModules
    .map(module => ({
      key: module.key,
      score: module.keywords.reduce((sum, keyword) => sum + (text.includes(keyword.toLowerCase()) ? 1 : 0), 0),
    }))
    .filter(module => module.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(module => module.key)

  if (/报价|价格|费用|运费|多少钱|仓库|亚马逊|fba/i.test(question) && !scored.includes('route-cargo')) {
    scored.push('route-cargo')
  }
  if (/危险品|风险|违禁|敏感货|电池|液体|粉末/i.test(question) && !scored.includes('customs-policy')) {
    scored.push('customs-policy')
  }
  return scored.length ? Array.from(new Set(scored)).slice(0, 3) : ['general']
}

interface EmbeddingModelRow {
  name: string
  base_url: string
  api_key_ciphertext: string
  upstream_model: string
}

interface ProviderRoute {
  baseUrl: string
  apiKey: string
}

class UpstreamRouteError extends Error {}

function safeFilename(filename: string): string {
  return filename.replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_').replace(/^_+/, '').slice(0, 160) || `document${Date.now()}`
}

function vectorLiteral(values: number[]): string {
  return `[${values.map(value => Number.isFinite(value) ? value : 0).join(',')}]`
}

function embeddingJson(values: number[]): string {
  return JSON.stringify(values.map(value => Number.isFinite(value) ? value : 0))
}

async function hasVectorSupport(client?: PoolClient): Promise<boolean> {
  if (!client && vectorSupportCache !== null) return vectorSupportCache
  const sql = `SELECT EXISTS (
     SELECT 1 FROM information_schema.columns
     WHERE table_name = 'knowledge_embeddings' AND column_name = 'embedding'
   ) AS supported`
  const rows = client
    ? (await client.query<{ supported: boolean }>(sql)).rows
    : await query<{ supported: boolean }>(sql)
  const supported = rows[0]?.supported === true
  if (!client) vectorSupportCache = supported
  return supported
}

function cosineSimilarity(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length)
  let dot = 0
  let normA = 0
  let normB = 0
  for (let index = 0; index < length; index += 1) {
    const av = Number(a[index]) || 0
    const bv = Number(b[index]) || 0
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  if (!normA || !normB) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function normalizeText(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function tokenizeEstimate(value: string): number {
  return Math.ceil(Buffer.byteLength(value, 'utf8') / 2)
}

export async function storeUploadedKnowledgeFile(accountId: string, filename: string, buffer: Buffer): Promise<string> {
  const ext = extname(filename).toLowerCase()
  if (!allowedExtensions.has(ext)) throw new Error('KNOWLEDGE_FILE_TYPE_UNSUPPORTED')
  const dir = join(config.knowledgeStorageDir, accountId)
  await mkdir(dir, { recursive: true })
  const fullPath = join(dir, `${Date.now()}-${randomUUID()}-${safeFilename(filename)}`)
  await writeFile(fullPath, buffer)
  return fullPath
}

async function parseDocument(filePath: string, filename: string): Promise<string> {
  const ext = extname(filename).toLowerCase()
  const buffer = await readFile(filePath)
  if (ext === '.txt' || ext === '.md') return normalizeText(buffer.toString('utf8'))
  if (ext === '.pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) })
    try {
      const parsed = await parser.getText()
      return normalizeText(parsed.text || '')
    } finally {
      await parser.destroy()
    }
  }
  if (ext === '.docx') {
    const parsed = await mammoth.extractRawText({ buffer })
    return normalizeText(parsed.value || '')
  }
  throw new Error('KNOWLEDGE_FILE_TYPE_UNSUPPORTED')
}

function splitChunks(text: string): string[] {
  const normalized = normalizeText(text)
  const chunks: string[] = []
  let start = 0
  while (start < normalized.length) {
    const raw = normalized.slice(start, start + chunkSize)
    const chunk = normalizeText(raw)
    if (chunk.length >= 40) chunks.push(chunk)
    if (start + chunkSize >= normalized.length) break
    start += chunkSize - chunkOverlap
  }
  return chunks
}

async function loadEmbeddingModel(client?: PoolClient): Promise<EmbeddingModelRow> {
  const sql = `SELECT name, base_url, api_key_ciphertext, upstream_model
     FROM embedding_models
     WHERE enabled = TRUE
     ORDER BY is_default DESC, created_at ASC
     LIMIT 1`
  const rows = client
    ? (await client.query<EmbeddingModelRow>(sql)).rows
    : await query<EmbeddingModelRow>(sql)
  const model = rows[0]
  if (!model) throw new Error('EMBEDDING_MODEL_NOT_CONFIGURED')
  return model
}

async function createEmbedding(input: string, model?: EmbeddingModelRow): Promise<{ embedding: number[]; modelName: string }> {
  const embeddingModel = model || await loadEmbeddingModel()
  const response = await fetch(`${embeddingModel.base_url.replace(/\/+$/, '')}/embeddings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${decryptSecret(embeddingModel.api_key_ciphertext)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: embeddingModel.upstream_model, input }),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`EMBEDDING_UPSTREAM_${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`)
  }
  const payload = await response.json() as any
  const embedding = payload?.data?.[0]?.embedding
  if (!Array.isArray(embedding)) throw new Error('EMBEDDING_RESPONSE_INVALID')
  return { embedding: embedding.map(Number), modelName: embeddingModel.upstream_model }
}

export async function indexKnowledgeDocument(documentId: string): Promise<{ documentId: string; chunkCount: number }> {
  const document = (await query<{
    id: string
    account_id: string
    knowledge_base_id: string
    filename: string
    file_path: string
  }>(
    `SELECT id, account_id, knowledge_base_id, filename, file_path
     FROM knowledge_documents WHERE id = $1`,
    [documentId],
  ))[0]
  if (!document) throw new Error('KNOWLEDGE_DOCUMENT_NOT_FOUND')

  try {
    const text = await parseDocument(document.file_path, document.filename)
    const chunks = splitChunks(text)
    if (!chunks.length) throw new Error('KNOWLEDGE_DOCUMENT_EMPTY')
    const embeddingModel = await loadEmbeddingModel()
    await transaction(async (client) => {
      const vectorSupported = await hasVectorSupport(client)
      await client.query('DELETE FROM knowledge_chunks WHERE document_id = $1', [documentId])
      for (const [index, content] of chunks.entries()) {
        const chunk = await client.query<{ id: string }>(
          `INSERT INTO knowledge_chunks (
             document_id, knowledge_base_id, account_id, chunk_index, title, content, token_estimate
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            documentId,
            document.knowledge_base_id,
            document.account_id,
            index,
            document.filename,
            content,
            tokenizeEstimate(content),
          ],
        )
        const embedded = await createEmbedding(content, embeddingModel)
        if (vectorSupported) {
          await client.query(
            `INSERT INTO knowledge_embeddings (
               chunk_id, knowledge_base_id, account_id, embedding_model, embedding_json, embedding, status
             ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::vector, 'indexed')`,
            [
              chunk.rows[0].id,
              document.knowledge_base_id,
              document.account_id,
              embedded.modelName,
              embeddingJson(embedded.embedding),
              vectorLiteral(embedded.embedding),
            ],
          )
        } else {
          await client.query(
            `INSERT INTO knowledge_embeddings (
               chunk_id, knowledge_base_id, account_id, embedding_model, embedding_json, status
             ) VALUES ($1, $2, $3, $4, $5::jsonb, 'indexed')`,
            [
              chunk.rows[0].id,
              document.knowledge_base_id,
              document.account_id,
              embedded.modelName,
              embeddingJson(embedded.embedding),
            ],
          )
        }
      }
      await client.query(
        `UPDATE knowledge_documents
         SET status = 'indexed', chunk_count = $2, error_message = NULL, updated_at = NOW()
         WHERE id = $1`,
        [documentId, chunks.length],
      )
    })
    return { documentId, chunkCount: chunks.length }
  } catch (err) {
    await query(
      `UPDATE knowledge_documents
       SET status = 'failed', error_message = $2, updated_at = NOW()
       WHERE id = $1`,
      [documentId, err instanceof Error ? err.message.slice(0, 1000) : 'INDEX_FAILED'],
    )
    throw err
  }
}

export async function queryKnowledgeBase(input: {
  accountId: string
  knowledgeBaseId?: string
  moduleKeys?: string[]
  queryText: string
  topK?: number
  minScore?: number
}) {
  const started = Date.now()
  const topK = Math.min(20, Math.max(1, Math.floor(Number(input.topK ?? defaultTopK))))
  const minScore = Math.max(-1, Math.min(1, Number(input.minScore ?? defaultMinScore)))
  const question = normalizeText(input.queryText).slice(0, 20_000)
  if (!question) throw new Error('RAG_QUERY_REQUIRED')
  const moduleKeys = normalizeModuleKeys(input.moduleKeys)
  const kbRows = await query<{ id: string; name: string; module_key: string; chunk_count: number }>(
    `SELECT knowledge_bases.id,
            knowledge_bases.name,
            knowledge_bases.module_key,
            COALESCE(SUM(knowledge_documents.chunk_count), 0)::int AS chunk_count
     FROM knowledge_bases
     LEFT JOIN knowledge_documents
       ON knowledge_documents.knowledge_base_id = knowledge_bases.id
      AND knowledge_documents.status = 'indexed'
     WHERE knowledge_bases.account_id = $1
       AND knowledge_bases.enabled = TRUE
       AND (
         ($2::uuid IS NOT NULL AND knowledge_bases.id = $2)
         OR (
           $2::uuid IS NULL
           AND (
             cardinality($3::text[]) = 0
             OR knowledge_bases.module_key = ANY($3::text[])
             OR knowledge_bases.module_key = 'general'
           )
         )
       )
     GROUP BY knowledge_bases.id
     ORDER BY
       CASE WHEN knowledge_bases.id = $2 THEN 0 ELSE 1 END,
       CASE WHEN cardinality($3::text[]) > 0 AND knowledge_bases.module_key = ANY($3::text[]) THEN 0 ELSE 1 END,
       COALESCE(SUM(knowledge_documents.chunk_count), 0) DESC,
       knowledge_bases.updated_at DESC,
       knowledge_bases.created_at DESC
     LIMIT 8`,
    [input.accountId, input.knowledgeBaseId || null, moduleKeys],
  )
  if (!kbRows.length) throw new Error('KNOWLEDGE_BASE_NOT_FOUND')
  const candidateKbIds = kbRows.map(row => row.id)
  const embedded = await createEmbedding(question)
  if (await hasVectorSupport()) {
    const rows = await query<{
      chunk_id: string
      knowledge_base_id: string
      knowledge_base_name: string
      module_key: string
      document_id: string
      filename: string
      content: string
      chunk_index: number
      title: string | null
      page_number: number | null
      score: string
    }>(
      `SELECT chunks.id AS chunk_id,
              embeddings.knowledge_base_id,
              bases.name AS knowledge_base_name,
              bases.module_key,
              documents.id AS document_id,
              documents.filename,
              chunks.content,
              chunks.chunk_index,
              chunks.title,
              chunks.page_number,
              (1 - (embeddings.embedding <=> $3::vector))::text AS score
       FROM knowledge_embeddings embeddings
       JOIN knowledge_bases bases ON bases.id = embeddings.knowledge_base_id
       JOIN knowledge_chunks chunks ON chunks.id = embeddings.chunk_id
       JOIN knowledge_documents documents ON documents.id = chunks.document_id
       WHERE embeddings.account_id = $1
         AND embeddings.knowledge_base_id = ANY($2::uuid[])
         AND embeddings.embedding IS NOT NULL
         AND documents.status = 'indexed'
       ORDER BY embeddings.embedding <=> $3::vector
       LIMIT $4`,
      [input.accountId, candidateKbIds, vectorLiteral(embedded.embedding), topK],
    )
    const hits = rows
      .map(row => ({ ...row, score: Number(row.score) }))
      .filter(row => row.score >= minScore)
    await query(
      `INSERT INTO rag_query_logs (account_id, knowledge_base_id, query, top_k, min_score, hit_count, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [input.accountId, kbRows[0].id, question, topK, minScore, hits.length, Date.now() - started],
    )
    return {
      knowledgeBaseId: kbRows[0].id,
      knowledgeBaseIds: candidateKbIds,
      moduleKeys: Array.from(new Set(kbRows.map(row => row.module_key))),
      hits,
    }
  }
  const rows = await query<{
    chunk_id: string
    knowledge_base_id: string
    knowledge_base_name: string
    module_key: string
    document_id: string
    filename: string
    content: string
    chunk_index: number
    title: string | null
    page_number: number | null
    embedding_json: number[]
  }>(
    `SELECT chunks.id AS chunk_id,
            embeddings.knowledge_base_id,
            bases.name AS knowledge_base_name,
            bases.module_key,
            documents.id AS document_id,
            documents.filename,
            chunks.content,
            chunks.chunk_index,
            chunks.title,
            chunks.page_number,
            embeddings.embedding_json
     FROM knowledge_embeddings embeddings
     JOIN knowledge_bases bases ON bases.id = embeddings.knowledge_base_id
     JOIN knowledge_chunks chunks ON chunks.id = embeddings.chunk_id
     JOIN knowledge_documents documents ON documents.id = chunks.document_id
     WHERE embeddings.account_id = $1
       AND embeddings.knowledge_base_id = ANY($2::uuid[])
       AND documents.status = 'indexed'
     LIMIT 2000`,
    [input.accountId, candidateKbIds],
  )
  const hits = rows
    .map(row => ({ ...row, score: cosineSimilarity(embedded.embedding, row.embedding_json || []) }))
    .filter(row => row.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
  await query(
    `INSERT INTO rag_query_logs (account_id, knowledge_base_id, query, top_k, min_score, hit_count, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.accountId, kbRows[0].id, question, topK, minScore, hits.length, Date.now() - started],
  )
  return {
    knowledgeBaseId: kbRows[0].id,
    knowledgeBaseIds: candidateKbIds,
    moduleKeys: Array.from(new Set(kbRows.map(row => row.module_key))),
    hits,
  }
}

async function providerRoute(pricing: PricingRow): Promise<ProviderRoute> {
  const rows = await query<{ base_url: string; api_key_ciphertext: string }>(
    `SELECT base_url, api_key_ciphertext
     FROM model_providers
     WHERE enabled = TRUE AND ($1::uuid IS NULL OR id = $1)
     ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END, is_default DESC, created_at ASC
     LIMIT 1`,
    [pricing.provider_id],
  )
  const provider = rows[0]
  if (provider) {
    return {
      baseUrl: provider.base_url.replace(/\/+$/, ''),
      apiKey: decryptSecret(provider.api_key_ciphertext),
    }
  }
  if (pricing.provider_id) throw new UpstreamRouteError('MODEL_PROVIDER_NOT_AVAILABLE')
  if (!config.modelBaseUrl || !config.modelApiKey) throw new Error('MODEL_GATEWAY_NOT_CONFIGURED')
  return { baseUrl: config.modelBaseUrl, apiKey: config.modelApiKey }
}

function usageFromObject(payload: any): Usage {
  const usage = payload?.usage || payload?.response?.usage
  return {
    promptTokens: Number(usage?.prompt_tokens ?? usage?.input_tokens ?? 0),
    completionTokens: Number(usage?.completion_tokens ?? usage?.output_tokens ?? 0),
  }
}

function assistantContent(payload: any): string {
  const message = payload?.choices?.[0]?.message?.content ?? payload?.output_text
  if (typeof message === 'string') return message.trim()
  if (Array.isArray(message)) {
    return message.map(item => typeof item === 'string' ? item : String(item?.text ?? '')).join('').trim()
  }
  return ''
}

async function upstreamError(response: Response): Promise<UpstreamRouteError> {
  const text = await response.text()
  let detail = text
  try {
    const payload = JSON.parse(text)
    detail = String(payload?.error?.message ?? payload?.error ?? payload?.message ?? text)
  } catch {
    // Keep plain text detail.
  }
  return new UpstreamRouteError(`UPSTREAM_${response.status}: ${detail.replace(/\s+/g, ' ').slice(0, 500)}`)
}

export async function runManagedChatCompletion(accountId: string, payload: any, metadata: RequestMetadata): Promise<{ reply: string; requestId: string; model: string; creditsCost?: number }> {
  let pricing: PricingRow | null = null
  try {
    const reserved = await reserveCredits(accountId, metadata, payload)
    const failures: string[] = []
    for (const candidate of reserved.pricingCandidates) {
      pricing = candidate
      try {
        const provider = await providerRoute(candidate)
        const response = await fetch(`${provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${provider.apiKey}`,
            'Content-Type': 'application/json',
            'X-Request-Id': metadata.requestId,
          },
          body: JSON.stringify({ ...payload, model: candidate.upstream_model, stream: false }),
        })
        if (!response.ok) throw await upstreamError(response)
        const result = await response.json() as any
        const settlement = await settleCredits(accountId, metadata, candidate, usageFromObject(result))
        return {
          reply: assistantContent(result) || '模型已完成处理，但没有返回文本内容。',
          requestId: metadata.requestId,
          model: candidate.model,
          creditsCost: settlement.cost,
        }
      } catch (err) {
        if (!(err instanceof UpstreamRouteError)) throw err
        failures.push(`${candidate.model}: ${err.message}`)
      }
    }
    throw new Error(`ALL_MODELS_FAILED: ${failures.join(' | ') || 'NO_ENABLED_MODEL'}`)
  } catch (err) {
    if (pricing) {
      await releaseCredits(accountId, metadata, pricing, err instanceof Error ? err.message : 'MODEL_GATEWAY_ERROR').catch(() => {})
    }
    throw err
  }
}

function leadAnalysis(message: string, reply: string) {
  const combined = `${message}\n${reply}`
  const demandType = /投诉|退款|不满|差评|赔偿/.test(combined)
    ? '投诉/风险'
    : /售后|退换|问题|故障/.test(combined)
      ? '售后'
      : /报价|价格|费用|多少钱|运费|成本/.test(combined)
        ? '价格咨询'
        : /合作|代理|加盟|采购|下单/.test(combined)
          ? '合作'
          : '其他'
  const intentLevel = demandType === '投诉/风险'
    ? 'risk'
    : /下单|采购|合作|马上|今天|报价|价格|多少钱|运费/.test(combined)
      ? 'high'
      : /了解|咨询|看看|方案/.test(combined)
        ? 'medium'
        : 'low'
  const followup = intentLevel === 'high'
    ? '建议销售当天跟进，确认预算、货量、线路和时效要求。'
    : intentLevel === 'risk'
      ? '建议人工优先介入，确认问题细节并安抚客户。'
      : '建议继续补充客户需求，等待下一轮咨询。'
  return {
    demandType,
    intentLevel,
    summary: message.slice(0, 220),
    followup,
  }
}

function compactKnowledgeContent(content: string): string {
  return normalizeText(content).replace(/\n+/g, ' ').slice(0, 900)
}

function extractKnowledgeFacts(content: string): string[] {
  const normalized = compactKnowledgeContent(content)
  const facts = new Set<string>()
  const patterns = [
    /\b[A-Z]{2,}\d+\b/g,
    /\b[A-Z]{2,}\d*[A-Z]*\b/g,
    /\b\d+(?:\.\d+)?\s*(?:RMB|元|KG|kg|公斤|天|自然日|%|小时)\b/g,
    /\b(?:包税|不包税|MEM\d+|IUSP|ABQ\d+|FBA)\b/gi,
  ]
  for (const pattern of patterns) {
    for (const match of normalized.matchAll(pattern)) {
      const value = match[0].trim()
      if (value.length >= 2) facts.add(value)
    }
  }
  return Array.from(facts).slice(0, 10)
}

function sourceBackedReply(message: string, hits: Array<{ content: string; filename?: string; knowledge_base_name?: string }>): string {
  const top = hits[0]
  const sourceName = top?.knowledge_base_name || top?.filename || '知识库'
  const content = compactKnowledgeContent(top?.content || '')
  if (!content) return '不确定，需要人工确认。'
  if (/报价|价格|费用|多少钱|运费|成本|仓库|亚马逊|fba/i.test(message)) {
    return `根据知识库「${sourceName}」：${content}\n\n请在发送客户前确认重量、仓库、税务类型、渠道和是否包含附加费用。`
  }
  return `根据知识库「${sourceName}」：${content}`
}

function simpleCustomerServiceReply(message: string): string | null {
  const normalized = normalizeText(message).replace(/\s+/g, '').toLowerCase()
  if (!normalized) return null

  const greetings = new Set([
    'hi',
    'hello',
    'hey',
    '你好',
    '您好',
    '在吗',
    '在不在',
    '有人吗',
    'hello你好',
  ])
  if (greetings.has(normalized)) {
    return '您好，我是 JellyAI 智能客服。您可以直接告诉我需要咨询的问题，我会先查询知识库；如果资料不足，我会提示转人工确认。'
  }

  if (/^(你是谁|你是什么|你是什么模型|介绍一下|你能做什么|怎么用|帮助|help)$/i.test(normalized)) {
    return '我是 JellyAI 智能客服，可以基于企业知识库回答客户问题，并把有价值的咨询同步到客户跟进面板。您可以直接发送报价、政策、售后或常见问题。'
  }

  return null
}

function requiresKnowledgeConfirmation(message: string): boolean {
  return /报价|价格|费用|多少钱|运费|成本|仓库|亚马逊|fba|危险品|违禁|敏感货|电池|液体|粉末|政策|海关|关税|清关|报关|扣关|赔偿/i.test(message)
}

async function recentConversationMemory(accountId: string, source: string, externalCustomerId: string): Promise<string> {
  const rows = await query<{ role: string; content: string; created_at: string }>(
    `SELECT e.role, e.content, e.created_at
       FROM customer_leads l
       JOIN customer_lead_events e ON e.lead_id = l.id
      WHERE l.account_id = $1
        AND l.source = $2
        AND l.external_customer_id = $3
      ORDER BY e.created_at DESC
      LIMIT 12`,
    [accountId, source, externalCustomerId],
  )
  return rows.reverse()
    .map(row => `${row.role === 'assistant' ? '客服' : row.role === 'user' ? '客户' : '系统'}：${normalizeText(row.content).slice(0, 700)}`)
    .join('\n')
}

function shouldUseSourceBackedReply(message: string, reply: string, hits: Array<{ content: string }>): boolean {
  const topContent = hits[0]?.content || ''
  if (!topContent) return false
  const normalizedReply = normalizeText(reply)
  if (!normalizedReply) return true
  if (/不确定|人工确认/.test(normalizedReply)) return false

  const isFactSensitiveQuestion = /报价|价格|费用|多少钱|运费|成本|仓库|亚马逊|fba|危险品|政策|关税|税|时效|渠道/i.test(message)
  if (!isFactSensitiveQuestion) return false

  const facts = extractKnowledgeFacts(topContent)
  if (!facts.length) return false
  const matchedFacts = facts.filter(fact => normalizedReply.includes(fact))
  return matchedFacts.length === 0
}

export async function syncLead(input: {
  accountId: string
  externalCustomerId: string
  displayName: string
  userMessage: string
  assistantMessage: string
  source?: string
}) {
  const source = String(input.source || 'web_customer_service').trim().replace(/[^\w:-]/g, '_').slice(0, 80) || 'web_customer_service'
  const analysis = leadAnalysis(input.userMessage, input.assistantMessage)
  return transaction(async (client) => {
    const lead = await client.query<{ id: string }>(
      `INSERT INTO customer_leads (
         account_id, source, external_customer_id, display_name, latest_message,
         demand_summary, intent_level, demand_type, followup_suggestion, last_contact_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (account_id, source, external_customer_id) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         latest_message = EXCLUDED.latest_message,
         demand_summary = EXCLUDED.demand_summary,
         intent_level = EXCLUDED.intent_level,
         demand_type = EXCLUDED.demand_type,
         followup_suggestion = EXCLUDED.followup_suggestion,
         last_contact_at = NOW(),
         updated_at = NOW()
       RETURNING id`,
      [
        input.accountId,
        source,
        input.externalCustomerId,
        input.displayName,
        input.userMessage,
        analysis.summary,
        analysis.intentLevel,
        analysis.demandType,
        analysis.followup,
      ],
    )
    const leadId = lead.rows[0].id
    await client.query(
      `INSERT INTO customer_lead_events (lead_id, account_id, role, content)
       VALUES ($1, $2, 'user', $3), ($1, $2, 'assistant', $4)`,
      [leadId, input.accountId, input.userMessage, input.assistantMessage],
    )
    await client.query(
      `INSERT INTO customer_lead_summaries (
         lead_id, account_id, summary, intent_level, demand_type, followup_suggestion
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [leadId, input.accountId, analysis.summary, analysis.intentLevel, analysis.demandType, analysis.followup],
    )
    return { leadId, ...analysis }
  })
}

export async function customerServiceReply(accountId: string, message: string, options: {
  knowledgeBaseId?: string
  source?: string
  externalCustomerId?: string
  displayName?: string
} = {}) {
  const moduleKeys = options.knowledgeBaseId ? undefined : classifyKnowledgeModules(message)
  const externalCustomerId = String(options.externalCustomerId || `web-${accountId}`).trim().slice(0, 180) || `web-${accountId}`
  const displayName = String(options.displayName || '网页访客').trim().slice(0, 120) || '网页访客'
  const source = String(options.source || 'web_customer_service').trim().slice(0, 80) || 'web_customer_service'
  const memory = await recentConversationMemory(accountId, source, externalCustomerId).catch(() => '')
  const simpleReply = simpleCustomerServiceReply(message)
  if (simpleReply) {
    const lead = await syncLead({
      accountId,
      externalCustomerId,
      displayName,
      source,
      userMessage: message,
      assistantMessage: simpleReply,
    })
    return {
      reply: simpleReply,
      requestId: '',
      model: 'jellyai-customer-service-rule',
      creditsCost: 0,
      sources: [],
      lead,
      knowledgeBaseId: null,
      moduleKeys: [],
    }
  }
  const rag = await queryKnowledgeBase({
    accountId,
    knowledgeBaseId: options.knowledgeBaseId,
    moduleKeys,
    queryText: message,
    topK: 5,
    minScore: 0.18,
  }).catch(error => {
    if (error instanceof Error && error.message === 'KNOWLEDGE_BASE_NOT_FOUND') {
      return { knowledgeBaseId: null, knowledgeBaseIds: [], moduleKeys: moduleKeys || [], hits: [] }
    }
    throw error
  })
  if (!rag.hits.length && requiresKnowledgeConfirmation(message)) {
    const payload = {
      messages: [
        {
          role: 'system',
          content: [
            '你是 JellyAI 智能客服，同时具备 Hermes 对话助手的自然沟通能力。',
            '当前问题涉及报价、政策、危险品、清关、税费或赔付等高风险事实，但没有命中客户知识库。',
            '不要编造具体价格、渠道、政策或承诺。可以说明需要补充哪些信息，并提示人工确认。',
            '回答要像正常客服对话一样自然，不要只输出一句模板。',
          ].join('\n'),
        },
        ...(memory ? [{ role: 'user', content: `历史上下文：\n${memory}` }] : []),
        { role: 'user', content: `客户问题：${message}` },
      ],
      temperature: 0.3,
      max_tokens: 700,
    }
    const metadata = createRequestMetadata({ 'x-jelly-skill-id': 'customer-service' })
    const completion = await runManagedChatCompletion(accountId, payload, metadata)
    const reply = completion.reply || '资料不足，需要人工确认。'
    const lead = await syncLead({
      accountId,
      externalCustomerId,
      displayName,
      source,
      userMessage: message,
      assistantMessage: reply,
    })
    return {
      ...completion,
      reply,
      sources: [],
      lead,
      knowledgeBaseId: rag.knowledgeBaseId,
      moduleKeys: rag.moduleKeys || moduleKeys || [],
    }
  }
  const context = rag.hits.length
    ? rag.hits.map((hit, index) => `资料 ${index + 1}（${hit.knowledge_base_name || hit.filename} / ${hit.filename} / ${hit.module_key || 'general'}）：\n${hit.content}`).join('\n\n')
    : '未检索到可用知识库资料。'
  const payload = {
    messages: [
      {
        role: 'system',
        content: [
          '你是 JellyAI 智能客服，同时具备 Hermes 对话助手的自然沟通能力。',
          '回答前已经完成客户知识库检索；有资料时优先依据资料回答。',
          '资料不足时，不要编造报价、政策、危险品、清关、税费或赔付等高风险事实；请说明需要人工确认或补充哪些信息。',
          '普通问候、产品介绍、沟通建议、流程说明等非高风险问题，可以像正常 Hermes 对话一样直接回答。',
          '回答要简洁、专业、便于直接发给客户。',
        ].join('\n'),
      },
      ...(memory ? [{ role: 'user', content: `历史上下文：\n${memory}` }] : []),
      { role: 'user', content: `知识库资料：\n${context}\n\n客户问题：${message}` },
    ],
    temperature: 0.2,
    max_tokens: 900,
  }
  const metadata = createRequestMetadata({ 'x-jelly-skill-id': 'customer-service' })
  const completion = await runManagedChatCompletion(accountId, payload, metadata)
  const reply = shouldUseSourceBackedReply(message, completion.reply, rag.hits)
    ? sourceBackedReply(message, rag.hits)
    : completion.reply
  const lead = await syncLead({
    accountId,
    externalCustomerId,
    displayName,
    source,
    userMessage: message,
    assistantMessage: reply,
  })
  return { ...completion, reply, sources: rag.hits, lead, knowledgeBaseId: rag.knowledgeBaseId, moduleKeys: rag.moduleKeys || moduleKeys || [] }
}

export async function deleteKnowledgeDocument(documentId: string): Promise<void> {
  const rows = await query<{ file_path: string }>(
    'DELETE FROM knowledge_documents WHERE id = $1 RETURNING file_path',
    [documentId],
  )
  if (!rows[0]) throw new Error('KNOWLEDGE_DOCUMENT_NOT_FOUND')
  await unlink(rows[0].file_path).catch(() => {})
}
