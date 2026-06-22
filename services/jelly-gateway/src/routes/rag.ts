import Router from '@koa/router'
import multer from '@koa/multer'
import { claims, requireAccess } from '../auth.js'
import { query, transaction } from '../db.js'
import { ensureDefaultAccountSkills } from '../entitlements.js'
import { decryptSecret, encryptSecret } from '../security.js'
import {
  customerServiceReply,
  deleteKnowledgeDocument,
  indexKnowledgeDocument,
  queryKnowledgeBase,
  storeUploadedKnowledgeFile,
} from '../services/rag.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
})

function body(ctx: any): Record<string, any> {
  return ctx.request?.body ?? {}
}

function error(ctx: any, err: unknown) {
  const code = err instanceof Error ? err.message : 'REQUEST_FAILED'
  ctx.status = code === 'KNOWLEDGE_BASE_NOT_FOUND' || code === 'KNOWLEDGE_DOCUMENT_NOT_FOUND'
    ? 404
    : code === 'SKILL_NOT_ENTITLED'
      ? 403
      : code === 'INSUFFICIENT_CREDITS'
        ? 402
        : 400
  ctx.body = { code, error: code }
}

async function requireSkill(accountId: string, skillId: string) {
  const rows = await query<{ enabled: boolean }>(
    'SELECT enabled FROM skill_entitlements WHERE account_id = $1 AND skill_id = $2',
    [accountId, skillId],
  )
  if (rows[0]?.enabled !== true) throw new Error('SKILL_NOT_ENTITLED')
}

async function requireAccountKnowledgeBase(accountId: string, kbId: string) {
  const kb = (await query<{ id: string; account_id: string }>(
    'SELECT id, account_id FROM knowledge_bases WHERE id = $1 AND account_id = $2',
    [kbId, accountId],
  ))[0]
  if (!kb) throw new Error('KNOWLEDGE_BASE_NOT_FOUND')
  return kb
}

async function requireAccountDocument(accountId: string, documentId: string) {
  const document = (await query<{ id: string; knowledge_base_id: string; account_id: string }>(
    `SELECT id, knowledge_base_id, account_id
     FROM knowledge_documents
     WHERE id = $1 AND account_id = $2`,
    [documentId, accountId],
  ))[0]
  if (!document) throw new Error('KNOWLEDGE_DOCUMENT_NOT_FOUND')
  return document
}

async function listKnowledgeBases(accountId: string) {
  return query(
    `SELECT bases.id, bases.account_id, bases.name, bases.module_key, bases.description, bases.enabled, bases.created_at, bases.updated_at,
            COALESCE(COUNT(documents.id), 0)::int AS document_count,
            COALESCE(SUM(documents.chunk_count), 0)::int AS chunk_count
     FROM knowledge_bases bases
     LEFT JOIN knowledge_documents documents ON documents.knowledge_base_id = bases.id
     WHERE bases.account_id = $1
     GROUP BY bases.id
     ORDER BY bases.updated_at DESC`,
    [accountId],
  )
}

async function listKnowledgeDocuments(kbId: string) {
  return query(
    `SELECT id, knowledge_base_id, filename, content_type, file_size, status, chunk_count,
            error_message, created_at, updated_at
     FROM knowledge_documents
     WHERE knowledge_base_id = $1
     ORDER BY created_at DESC`,
    [kbId],
  )
}

async function createKnowledgeBase(accountId: string, input: Record<string, any>) {
  const name = String(input.name ?? '').trim()
  if (!name) throw new Error('KNOWLEDGE_BASE_NAME_REQUIRED')
  const moduleKey = normalizeModuleKey(input.moduleKey ?? input.module_key)
  const rows = await query(
    `INSERT INTO knowledge_bases (account_id, name, module_key, description, enabled)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, account_id, name, module_key, description, enabled, created_at, updated_at`,
    [accountId, name, moduleKey, String(input.description ?? '').trim(), input.enabled !== false],
  )
  return rows[0]
}

const knownModuleKeys = new Set([
  'general',
  'quote',
  'route-cargo',
  'sales-script',
  'customs-policy',
  'customer-feedback',
  'risk-dangerous',
])

function normalizeModuleKey(value: unknown): string {
  const key = String(value ?? 'general').trim()
  return knownModuleKeys.has(key) ? key : 'general'
}

async function uploadKnowledgeDocument(kb: { id: string; account_id: string }, file: { originalname: string; mimetype?: string; buffer: Buffer; size: number }) {
  const filePath = await storeUploadedKnowledgeFile(kb.account_id, file.originalname, file.buffer)
  const document = (await query<{ id: string }>(
    `INSERT INTO knowledge_documents (
       knowledge_base_id, account_id, filename, content_type, file_path, file_size, status
     ) VALUES ($1, $2, $3, $4, $5, $6, 'uploaded')
     RETURNING id`,
    [kb.id, kb.account_id, file.originalname, file.mimetype || '', filePath, file.size],
  ))[0]
  return indexKnowledgeDocument(document.id)
}

export const ragRoutes = new Router()

ragRoutes.get('/api/jelly/admin/embedding-models', requireAccess('admin'), async (ctx) => {
  ctx.body = await query(
    `SELECT id, name, base_url, upstream_model, enabled, is_default,
            (api_key_ciphertext <> '') AS api_key_configured, created_at, updated_at
     FROM embedding_models
     ORDER BY is_default DESC, created_at ASC`,
  )
})

ragRoutes.put('/api/jelly/admin/embedding-models/:name', requireAccess('admin'), async (ctx) => {
  try {
    const input = body(ctx)
    const name = String(ctx.params.name ?? '').trim()
    const baseUrl = String(input.baseUrl ?? '').trim().replace(/\/+$/, '')
    const upstreamModel = String(input.upstreamModel ?? '').trim()
    const apiKey = String(input.apiKey ?? '').trim()
    if (!name || !baseUrl || !upstreamModel) throw new Error('EMBEDDING_MODEL_FIELDS_REQUIRED')
    ctx.body = await transaction(async (client) => {
      const existing = await client.query<{ api_key_ciphertext: string }>(
        'SELECT api_key_ciphertext FROM embedding_models WHERE name = $1',
        [name],
      )
      const apiKeyCiphertext = apiKey ? encryptSecret(apiKey) : existing.rows[0]?.api_key_ciphertext
      if (!apiKeyCiphertext) throw new Error('EMBEDDING_API_KEY_REQUIRED')
      if (input.isDefault === true) {
        await client.query('UPDATE embedding_models SET is_default = FALSE, updated_at = NOW() WHERE is_default = TRUE')
      }
      const result = await client.query(
        `INSERT INTO embedding_models (name, base_url, api_key_ciphertext, upstream_model, enabled, is_default)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (name) DO UPDATE SET
           base_url = EXCLUDED.base_url,
           api_key_ciphertext = EXCLUDED.api_key_ciphertext,
           upstream_model = EXCLUDED.upstream_model,
           enabled = EXCLUDED.enabled,
           is_default = EXCLUDED.is_default,
           updated_at = NOW()
         RETURNING id, name, base_url, upstream_model, enabled, is_default,
                   (api_key_ciphertext <> '') AS api_key_configured, created_at, updated_at`,
        [name, baseUrl, apiKeyCiphertext, upstreamModel, input.enabled !== false, input.isDefault === true],
      )
      return result.rows[0]
    })
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/admin/accounts/:accountId/knowledge-bases', requireAccess('admin'), async (ctx) => {
  ctx.body = await listKnowledgeBases(ctx.params.accountId)
})

ragRoutes.post('/api/jelly/admin/accounts/:accountId/knowledge-bases', requireAccess('admin'), async (ctx) => {
  try {
    ctx.status = 201
    ctx.body = await createKnowledgeBase(ctx.params.accountId, body(ctx))
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.patch('/api/jelly/admin/knowledge-bases/:kbId', requireAccess('admin'), async (ctx) => {
  try {
    const input = body(ctx)
    const rows = await query(
      `UPDATE knowledge_bases
       SET name = COALESCE($2, name),
           description = COALESCE($3, description),
           enabled = COALESCE($4, enabled),
           module_key = COALESCE($5, module_key),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, account_id, name, module_key, description, enabled, created_at, updated_at`,
      [
        ctx.params.kbId,
        input.name ? String(input.name).trim() : null,
        input.description === undefined ? null : String(input.description).trim(),
        input.enabled === undefined ? null : input.enabled !== false,
        input.moduleKey === undefined && input.module_key === undefined ? null : normalizeModuleKey(input.moduleKey ?? input.module_key),
      ],
    )
    if (!rows[0]) throw new Error('KNOWLEDGE_BASE_NOT_FOUND')
    ctx.body = rows[0]
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/admin/knowledge-bases/:kbId/documents', requireAccess('admin'), async (ctx) => {
  ctx.body = await listKnowledgeDocuments(ctx.params.kbId)
})

ragRoutes.post('/api/jelly/admin/knowledge-bases/:kbId/documents', requireAccess('admin'), upload.single('file'), async (ctx) => {
  try {
    const file = (ctx as any).file as { originalname: string; mimetype?: string; buffer: Buffer; size: number } | undefined
    if (!file) throw new Error('KNOWLEDGE_FILE_REQUIRED')
    const kb = (await query<{ id: string; account_id: string }>(
      'SELECT id, account_id FROM knowledge_bases WHERE id = $1',
      [ctx.params.kbId],
    ))[0]
    if (!kb) throw new Error('KNOWLEDGE_BASE_NOT_FOUND')
    ctx.status = 201
    ctx.body = await uploadKnowledgeDocument(kb, file)
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.delete('/api/jelly/admin/documents/:documentId', requireAccess('admin'), async (ctx) => {
  try {
    await deleteKnowledgeDocument(ctx.params.documentId)
    ctx.body = { success: true }
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/admin/documents/:documentId/reindex', requireAccess('admin'), async (ctx) => {
  try {
    ctx.body = await indexKnowledgeDocument(ctx.params.documentId)
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/admin/knowledge-bases/:kbId/query-test', requireAccess('admin'), async (ctx) => {
  try {
    const kb = (await query<{ account_id: string }>(
      'SELECT account_id FROM knowledge_bases WHERE id = $1',
      [ctx.params.kbId],
    ))[0]
    if (!kb) throw new Error('KNOWLEDGE_BASE_NOT_FOUND')
    ctx.body = await queryKnowledgeBase({
      accountId: kb.account_id,
      knowledgeBaseId: ctx.params.kbId,
      queryText: String(body(ctx).query ?? ''),
      topK: body(ctx).topK,
      minScore: body(ctx).minScore,
    })
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/knowledge-bases', requireAccess('account'), async (ctx) => {
  ctx.body = await listKnowledgeBases(claims(ctx).sub)
})

ragRoutes.post('/api/jelly/knowledge-bases', requireAccess('account'), async (ctx) => {
  try {
    ctx.status = 201
    ctx.body = await createKnowledgeBase(claims(ctx).sub, body(ctx))
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.patch('/api/jelly/knowledge-bases/:kbId', requireAccess('account'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    await requireAccountKnowledgeBase(accountId, ctx.params.kbId)
    const input = body(ctx)
    const rows = await query(
      `UPDATE knowledge_bases
       SET name = COALESCE($3, name),
           description = COALESCE($4, description),
           enabled = COALESCE($5, enabled),
           module_key = COALESCE($6, module_key),
           updated_at = NOW()
       WHERE id = $1 AND account_id = $2
       RETURNING id, account_id, name, module_key, description, enabled, created_at, updated_at`,
      [
        ctx.params.kbId,
        accountId,
        input.name ? String(input.name).trim() : null,
        input.description === undefined ? null : String(input.description).trim(),
        input.enabled === undefined ? null : input.enabled !== false,
        input.moduleKey === undefined && input.module_key === undefined ? null : normalizeModuleKey(input.moduleKey ?? input.module_key),
      ],
    )
    ctx.body = rows[0]
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/knowledge-bases/:kbId/documents', requireAccess('account'), async (ctx) => {
  try {
    await requireAccountKnowledgeBase(claims(ctx).sub, ctx.params.kbId)
    ctx.body = await listKnowledgeDocuments(ctx.params.kbId)
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/knowledge-bases/:kbId/documents', requireAccess('account'), upload.single('file'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    const file = (ctx as any).file as { originalname: string; mimetype?: string; buffer: Buffer; size: number } | undefined
    if (!file) throw new Error('KNOWLEDGE_FILE_REQUIRED')
    const kb = await requireAccountKnowledgeBase(accountId, ctx.params.kbId)
    ctx.status = 201
    ctx.body = await uploadKnowledgeDocument(kb, file)
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.delete('/api/jelly/documents/:documentId', requireAccess('account'), async (ctx) => {
  try {
    await requireAccountDocument(claims(ctx).sub, ctx.params.documentId)
    await deleteKnowledgeDocument(ctx.params.documentId)
    ctx.body = { success: true }
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/documents/:documentId/reindex', requireAccess('account'), async (ctx) => {
  try {
    await requireAccountDocument(claims(ctx).sub, ctx.params.documentId)
    ctx.body = await indexKnowledgeDocument(ctx.params.documentId)
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/rag/query', requireAccess('account'), async (ctx) => {
  try {
    ctx.body = await queryKnowledgeBase({
      accountId: claims(ctx).sub,
      knowledgeBaseId: String(body(ctx).knowledgeBaseId ?? '').trim() || undefined,
      moduleKeys: Array.isArray(body(ctx).moduleKeys) ? body(ctx).moduleKeys.map(String) : undefined,
      queryText: String(body(ctx).query ?? ''),
      topK: body(ctx).topK,
      minScore: body(ctx).minScore,
    })
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.post('/api/jelly/customer-service/chat', requireAccess('account'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    await ensureDefaultAccountSkills(accountId)
    await requireSkill(accountId, 'customer-service')
    const message = String(body(ctx).message ?? '').trim()
    if (!message) throw new Error('CUSTOMER_SERVICE_MESSAGE_REQUIRED')
    if (message.length > 20_000) throw new Error('CUSTOMER_SERVICE_MESSAGE_TOO_LONG')
    const source = String(body(ctx).source ?? 'web_customer_service').trim().slice(0, 80) || 'web_customer_service'
    const externalCustomerId = String(body(ctx).externalCustomerId ?? `web-${accountId}`).trim().slice(0, 180) || `web-${accountId}`
    const displayName = String(body(ctx).displayName ?? '网页访客').trim().slice(0, 120) || '网页访客'
    ctx.body = await customerServiceReply(accountId, message, {
      knowledgeBaseId: String(body(ctx).knowledgeBaseId ?? '').trim() || undefined,
      source,
      externalCustomerId,
      displayName,
    })
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/customer-followup/leads', requireAccess('account'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    await ensureDefaultAccountSkills(accountId)
    await requireSkill(accountId, 'customer-followup')
    ctx.body = await query(
      `SELECT id, display_name, latest_message, demand_summary, intent_level, demand_type,
              followup_suggestion, status, last_contact_at, created_at, updated_at
       FROM customer_leads
       WHERE account_id = $1
       ORDER BY updated_at DESC
       LIMIT 200`,
      [accountId],
    )
  } catch (err) {
    error(ctx, err)
  }
})

ragRoutes.get('/api/jelly/customer-followup/leads/:leadId', requireAccess('account'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    await ensureDefaultAccountSkills(accountId)
    await requireSkill(accountId, 'customer-followup')
    const lead = (await query(
      `SELECT id, display_name, latest_message, demand_summary, intent_level, demand_type,
              followup_suggestion, status, last_contact_at, created_at, updated_at
       FROM customer_leads
       WHERE id = $1 AND account_id = $2`,
      [ctx.params.leadId, accountId],
    ))[0]
    if (!lead) throw new Error('CUSTOMER_LEAD_NOT_FOUND')
    const events = await query(
      `SELECT id, role, content, created_at
       FROM customer_lead_events
       WHERE lead_id = $1 AND account_id = $2
       ORDER BY created_at ASC`,
      [ctx.params.leadId, accountId],
    )
    ctx.body = { lead, events }
  } catch (err) {
    error(ctx, err)
  }
})
