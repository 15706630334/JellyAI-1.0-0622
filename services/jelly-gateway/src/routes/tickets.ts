import Router from '@koa/router'
import { claims, requireAccess } from '../auth.js'
import { query } from '../db.js'

function body(ctx: any): Record<string, any> {
  return ctx.request?.body ?? {}
}

function error(ctx: any, err: unknown) {
  const code = err instanceof Error ? err.message : 'REQUEST_FAILED'
  ctx.status = code === 'TICKET_NOT_FOUND' ? 404 : 400
  ctx.body = { code, error: code }
}

function cleanText(value: unknown, fallback = ''): string {
  return String(value ?? fallback).trim()
}

function normalizeConversation(value: unknown): Array<Record<string, string>> {
  if (!Array.isArray(value)) return []
  return value.slice(0, 30).map((item) => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    return {
      role: cleanText(row.role, 'message').slice(0, 40),
      content: cleanText(row.content).slice(0, 5000),
      createdAt: cleanText(row.createdAt).slice(0, 80),
    }
  }).filter(item => item.content)
}

export const ticketRoutes = new Router()

ticketRoutes.use('/api/jelly/tickets', requireAccess('account'))

ticketRoutes.get('/api/jelly/tickets', async (ctx) => {
  ctx.body = await query(
    `SELECT id, LPAD(ticket_no::text, 4, '0') AS ticket_number, title, description, conversation, source, priority, status, admin_note, created_at, updated_at
     FROM feedback_tickets
     WHERE account_id = $1
     ORDER BY priority ASC, updated_at DESC
     LIMIT 200`,
    [claims(ctx).sub],
  )
})

ticketRoutes.post('/api/jelly/tickets', async (ctx) => {
  try {
    const input = body(ctx)
    const title = cleanText(input.title, '工单反馈').slice(0, 120) || '工单反馈'
    const description = cleanText(input.description).slice(0, 20_000)
    const conversation = normalizeConversation(input.conversation)
    const source = cleanText(input.source, 'web').slice(0, 60) || 'web'
    if (!description && conversation.length === 0) throw new Error('TICKET_CONTENT_REQUIRED')
    const rows = await query(
      `INSERT INTO feedback_tickets (account_id, title, description, conversation, source)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING id, LPAD(ticket_no::text, 4, '0') AS ticket_number, title, description, conversation, source, priority, status, admin_note, created_at, updated_at`,
      [claims(ctx).sub, title, description, JSON.stringify(conversation), source],
    )
    ctx.status = 201
    ctx.body = rows[0]
  } catch (err) {
    error(ctx, err)
  }
})

ticketRoutes.patch('/api/jelly/tickets/:ticketId', async (ctx) => {
  try {
    const input = body(ctx)
    const rows = await query(
      `UPDATE feedback_tickets
       SET title = COALESCE($3, title),
           description = COALESCE($4, description),
           updated_at = NOW()
       WHERE id = $1 AND account_id = $2
       RETURNING id, LPAD(ticket_no::text, 4, '0') AS ticket_number, title, description, conversation, source, priority, status, admin_note, created_at, updated_at`,
      [
        ctx.params.ticketId,
        claims(ctx).sub,
        Object.prototype.hasOwnProperty.call(input, 'title') ? cleanText(input.title, '工单反馈').slice(0, 120) || '工单反馈' : null,
        Object.prototype.hasOwnProperty.call(input, 'description') ? cleanText(input.description).slice(0, 20_000) : null,
      ],
    )
    if (!rows[0]) throw new Error('TICKET_NOT_FOUND')
    ctx.body = rows[0]
  } catch (err) {
    error(ctx, err)
  }
})

ticketRoutes.delete('/api/jelly/tickets/:ticketId', async (ctx) => {
  try {
    const rows = await query(
      `DELETE FROM feedback_tickets
       WHERE id = $1 AND account_id = $2
       RETURNING id`,
      [ctx.params.ticketId, claims(ctx).sub],
    )
    if (!rows[0]) throw new Error('TICKET_NOT_FOUND')
    ctx.body = { success: true }
  } catch (err) {
    error(ctx, err)
  }
})
