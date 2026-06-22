import Router from '@koa/router'
import QRCode from 'qrcode'
import { claims, requireAccess } from '../auth.js'
import { config } from '../config.js'
import { query } from '../db.js'
import { ensureDefaultAccountSkills } from '../entitlements.js'
import { createOpaqueSecret, decryptSecret, encryptSecret, hashOpaqueSecret } from '../security.js'

function body(ctx: any): Record<string, any> {
  return ctx.request?.body ?? {}
}

function error(ctx: any, err: unknown) {
  const code = err instanceof Error ? err.message : 'WECOM_REQUEST_FAILED'
  ctx.status = [
    'WECOM_CHANNEL_NOT_FOUND',
    'WECOM_BIND_TOKEN_INVALID',
  ].includes(code)
    ? 404
    : code === 'WECOM_WEBHOOK_REQUIRED' || code === 'WECOM_WEBHOOK_INVALID'
      ? 400
      : 502
  ctx.body = { code, error: code }
}

function publicBaseUrl(ctx: any): string {
  if (config.publicBaseUrl) return config.publicBaseUrl
  const forwardedProto = String(ctx.headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
  const proto = forwardedProto || ctx.protocol || 'http'
  return `${proto}://${ctx.host}`
}

function webhookPrefix(webhookUrl: string): string {
  const match = webhookUrl.match(/[?&]key=([^&#]+)/)
  const key = match?.[1] || ''
  return key ? `key:${key.slice(0, 8)}` : webhookUrl.replace(/^https?:\/\//, '').slice(0, 24)
}

function normalizeWebhookUrl(input: unknown, required = true): string {
  const webhookUrl = String(input ?? '').trim()
  if (!webhookUrl) {
    if (required) throw new Error('WECOM_WEBHOOK_REQUIRED')
    return ''
  }
  if (!/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[A-Za-z0-9_-]+/.test(webhookUrl)) {
    throw new Error('WECOM_WEBHOOK_INVALID')
  }
  return webhookUrl
}

async function listChannels(accountId: string) {
  return query(
    `SELECT id, name, webhook_key_prefix, bot_id_prefix, bot_configured, enabled, last_test_at, last_push_at, last_error, created_at, updated_at
     FROM wecom_channels
     WHERE account_id = $1
     ORDER BY enabled DESC, updated_at DESC`,
    [accountId],
  )
}

async function requireChannel(accountId: string, channelId?: string) {
  const rows = await query<{ id: string; name: string; webhook_url_ciphertext: string | null; enabled: boolean }>(
    `SELECT id, name, webhook_url_ciphertext, enabled
     FROM wecom_channels
     WHERE account_id = $1
       AND ($2::uuid IS NULL OR id = $2)
     ORDER BY enabled DESC, updated_at DESC
     LIMIT 1`,
    [accountId, channelId || null],
  )
  const channel = rows[0]
  if (!channel) throw new Error('WECOM_CHANNEL_NOT_FOUND')
  return channel
}

async function saveChannel(accountId: string, input: Record<string, any>) {
  await ensureDefaultAccountSkills(accountId)
  const botId = String(input.botId ?? input.bot_id ?? '').trim()
  const appSecret = String(input.appSecret ?? input.app_secret ?? input.secret ?? '').trim()
  const webhookUrl = normalizeWebhookUrl(input.webhookUrl ?? input.webhook_url, !botId && !appSecret)
  const name = String(input.name ?? '智能客服企微机器人').trim() || '智能客服企微机器人'
  const rows = await query(
    `INSERT INTO wecom_channels (
       account_id, name, webhook_url_ciphertext, webhook_key_prefix,
       bot_id_ciphertext, bot_id_prefix, bot_secret_ciphertext, bot_configured, enabled
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
     RETURNING id, name, webhook_key_prefix, bot_id_prefix, bot_configured, enabled, last_test_at, last_push_at, last_error, created_at, updated_at`,
    [
      accountId,
      name,
      webhookUrl ? encryptSecret(webhookUrl) : null,
      webhookUrl ? webhookPrefix(webhookUrl) : '',
      botId ? encryptSecret(botId) : null,
      botId ? botId.slice(0, 8) : '',
      appSecret ? encryptSecret(appSecret) : null,
      Boolean(botId && appSecret),
    ],
  )
  return rows[0]
}

async function sendWecomText(webhookUrl: string, content: string) {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      msgtype: 'markdown',
      markdown: { content: content.slice(0, 3800) },
    }),
  })
  const payload = await response.json().catch(() => ({} as any))
  if (!response.ok || Number(payload?.errcode ?? 0) !== 0) {
    throw new Error(`WECOM_SEND_FAILED: ${payload?.errmsg || response.status}`)
  }
  return payload
}

async function pushMessage(accountId: string, input: Record<string, any>) {
  const channel = await requireChannel(accountId, String(input.channelId ?? input.channel_id ?? '').trim() || undefined)
  if (!channel.enabled) throw new Error('WECOM_CHANNEL_DISABLED')
  const content = String(input.content ?? input.message ?? '').trim()
  if (!content) throw new Error('WECOM_MESSAGE_REQUIRED')
  if (!channel.webhook_url_ciphertext) throw new Error('WECOM_WEBHOOK_REQUIRED')
  try {
    const payload = await sendWecomText(decryptSecret(channel.webhook_url_ciphertext), content)
    await query(
      `UPDATE wecom_channels SET last_push_at = NOW(), last_error = NULL, updated_at = NOW() WHERE id = $1`,
      [channel.id],
    )
    return { success: true, channelId: channel.id, result: payload }
  } catch (err) {
    await query(
      `UPDATE wecom_channels SET last_error = $2, updated_at = NOW() WHERE id = $1`,
      [channel.id, err instanceof Error ? err.message.slice(0, 1000) : 'WECOM_SEND_FAILED'],
    )
    throw err
  }
}

export const wecomRoutes = new Router()

wecomRoutes.get('/wecom/bind', async (ctx) => {
  ctx.type = 'text/html'
  ctx.body = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>绑定企业微信机器人 - JellyAI</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#111;color:#f4f4f4;margin:0;display:grid;place-items:center;min-height:100vh}.card{width:min(560px,calc(100vw - 32px));background:#2b2b2b;border:1px solid #444;border-radius:16px;padding:28px;box-shadow:0 20px 80px rgba(0,0,0,.35)}h1{margin:0 0 8px;font-size:28px}.muted{color:#aaa;line-height:1.6}label{display:block;margin-top:18px;color:#bbb;font-weight:700}input,textarea{width:100%;box-sizing:border-box;margin-top:8px;border:1px solid #555;border-radius:10px;background:#1d1d1d;color:#fff;padding:13px;font:inherit}button{margin-top:18px;width:100%;border:0;border-radius:10px;background:#fff;color:#111;font-weight:800;font-size:17px;padding:14px}.msg{margin-top:14px;color:#8be38b}.err{color:#ff7676}</style></head>
<body><main class="card"><h1>JellyAI 企业微信绑定</h1><div class="muted">在企业微信群添加机器人，复制 Webhook 地址后粘贴到这里。绑定后智能客服可把回复推送到该企微群。</div>
<form id="form"><label>通道名称</label><input name="name" placeholder="例如：售前客服群" value="企业微信群机器人"><label>企业微信机器人 Webhook</label><textarea name="webhookUrl" rows="4" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."></textarea><button>完成绑定</button><div id="msg"></div></form></main>
<script>const token=new URLSearchParams(location.search).get('token')||'';document.getElementById('form').addEventListener('submit',async e=>{e.preventDefault();const msg=document.getElementById('msg');msg.className='msg';msg.textContent='正在绑定...';const fd=new FormData(e.target);const r=await fetch('/api/jelly/wecom/bind-token/'+encodeURIComponent(token),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:fd.get('name'),webhookUrl:fd.get('webhookUrl')})});const j=await r.json().catch(()=>({}));if(r.ok){msg.textContent='绑定成功，可以回到 JellyAI 使用。'}else{msg.className='err';msg.textContent=j.error||j.code||'绑定失败';}});</script></body></html>`
})

wecomRoutes.post('/api/jelly/wecom/bind-token/:token', async (ctx) => {
  try {
    const token = String(ctx.params.token ?? '').trim()
    const tokenHash = hashOpaqueSecret(token)
    const rows = await query<{ id: string; account_id: string }>(
      `UPDATE wecom_bind_tokens
       SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING id, account_id`,
      [tokenHash],
    )
    const bindToken = rows[0]
    if (!bindToken) throw new Error('WECOM_BIND_TOKEN_INVALID')
    ctx.status = 201
    ctx.body = await saveChannel(bindToken.account_id, body(ctx))
  } catch (err) {
    error(ctx, err)
  }
})

wecomRoutes.get('/api/jelly/wecom/channels', requireAccess('account'), async (ctx) => {
  ctx.body = await listChannels(claims(ctx).sub)
})

wecomRoutes.post('/api/jelly/wecom/bind-tokens', requireAccess('account'), async (ctx) => {
  try {
    const accountId = claims(ctx).sub
    const token = createOpaqueSecret('jwb')
    await query(
      `INSERT INTO wecom_bind_tokens (account_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
      [accountId, hashOpaqueSecret(token)],
    )
    const bindUrl = `${publicBaseUrl(ctx)}/wecom/bind?token=${encodeURIComponent(token)}`
    ctx.body = {
      bindUrl,
      expiresInSeconds: 30 * 60,
      qrDataUrl: await QRCode.toDataURL(bindUrl, { margin: 1, width: 256 }),
    }
  } catch (err) {
    error(ctx, err)
  }
})

wecomRoutes.post('/api/jelly/wecom/channels', requireAccess('account'), async (ctx) => {
  try {
    ctx.status = 201
    ctx.body = await saveChannel(claims(ctx).sub, body(ctx))
  } catch (err) {
    error(ctx, err)
  }
})

wecomRoutes.patch('/api/jelly/wecom/channels/:channelId', requireAccess('account'), async (ctx) => {
  try {
    const input = body(ctx)
    const rows = await query(
      `UPDATE wecom_channels
       SET name = COALESCE($3, name),
           enabled = COALESCE($4, enabled),
           updated_at = NOW()
       WHERE id = $1 AND account_id = $2
       RETURNING id, name, webhook_key_prefix, enabled, last_test_at, last_push_at, last_error, created_at, updated_at`,
      [
        ctx.params.channelId,
        claims(ctx).sub,
        input.name === undefined ? null : String(input.name).trim(),
        input.enabled === undefined ? null : input.enabled === true,
      ],
    )
    if (!rows[0]) throw new Error('WECOM_CHANNEL_NOT_FOUND')
    ctx.body = rows[0]
  } catch (err) {
    error(ctx, err)
  }
})

wecomRoutes.delete('/api/jelly/wecom/channels/:channelId', requireAccess('account'), async (ctx) => {
  const rows = await query(
    'DELETE FROM wecom_channels WHERE id = $1 AND account_id = $2 RETURNING id',
    [ctx.params.channelId, claims(ctx).sub],
  )
  if (!rows[0]) {
    ctx.status = 404
    ctx.body = { code: 'WECOM_CHANNEL_NOT_FOUND', error: 'WECOM_CHANNEL_NOT_FOUND' }
    return
  }
  ctx.body = { success: true }
})

wecomRoutes.post('/api/jelly/wecom/channels/:channelId/test', requireAccess('account'), async (ctx) => {
  const accountId = claims(ctx).sub
  try {
    await pushMessage(accountId, {
      channelId: ctx.params.channelId,
      content: `**JellyAI 企业微信绑定测试**\n> 当前通道已成功绑定，智能客服、客户跟进和物流助手权限已默认开通。`,
    })
    await query('UPDATE wecom_channels SET last_test_at = NOW(), updated_at = NOW() WHERE id = $1', [ctx.params.channelId])
    ctx.body = { success: true }
  } catch (err) {
    error(ctx, err)
  }
})

wecomRoutes.post('/api/jelly/wecom/push', requireAccess('account'), async (ctx) => {
  try {
    ctx.body = await pushMessage(claims(ctx).sub, body(ctx))
  } catch (err) {
    error(ctx, err)
  }
})
