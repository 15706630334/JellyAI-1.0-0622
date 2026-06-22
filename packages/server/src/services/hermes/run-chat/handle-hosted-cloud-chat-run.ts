import { randomUUID } from 'crypto'
import type { Server, Socket } from 'socket.io'
import { addMessage, createSession, getSession, updateSessionStats } from '../../../db/hermes/session-store'
import { hostedCloudFetch } from '../../jellyai/device-session'
import { hostedAccountIdFromUsername, isJellyWebHostedMode } from '../../jellyai/web-hosted-mode'
import { logger } from '../../logger'
import { contentBlocksToString, extractTextForPreview } from './content-blocks'
import type { ContentBlock, SessionState } from './types'

interface HostedCloudRunData {
  input: string | ContentBlock[]
  display_input?: string | ContentBlock[] | null
  display_role?: 'user' | 'command'
  session_id?: string
  queue_id?: string
  peerExcludeSocketId?: string
}

function toChatHistory(messages: SessionState['messages']) {
  return messages
    .filter(message => message.role === 'user' || message.role === 'assistant' || message.role === 'system')
    .slice(-20)
    .map(message => ({
      role: message.role,
      content: String(message.content || ''),
    }))
    .filter(message => message.content.trim())
}

function extractAssistantText(payload: any): string {
  const choices = Array.isArray(payload?.choices) ? payload.choices : []
  const first = choices[0]
  return String(
    first?.message?.content
    ?? first?.delta?.content
    ?? payload?.reply
    ?? payload?.output_text
    ?? '',
  ).trim()
}

function errorMessage(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error)
  if (code.includes('INSUFFICIENT_CREDITS')) return '积分不足，请联系管理员充值。'
  if (code.includes('HOSTED_SESSION_REQUIRED')) return '登录状态已失效，请退出后重新登录。'
  if (code.includes('ACCOUNT_EXPIRED')) return '授权已到期，请联系管理员续费。'
  if (code.includes('ACCOUNT_DISABLED')) return '账号已停用，请联系管理员。'
  return `JellyAI 暂时无法回复：${code}`
}

async function cloudChat(accountId: string, messages: Array<{ role: string; content: string }>): Promise<string> {
  const response = await hostedCloudFetch(accountId, '/api/jelly/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stream: false,
      messages: [
        {
          role: 'system',
          content: '你是 JellyAI 提供的 AI 助手，通过 JellyAI Gateway 路由服务运行。请直接、准确地回答用户问题。',
        },
        ...messages,
      ],
    }),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(payload?.code || payload?.error || `HTTP_${response.status}`))
  const reply = extractAssistantText(payload)
  if (!reply) throw new Error('EMPTY_MODEL_RESPONSE')
  return reply
}

export async function handleHostedCloudChatRun(args: {
  nsp: ReturnType<Server['of']>
  socket: Socket
  data: HostedCloudRunData
  profile: string
  sessionMap: Map<string, SessionState>
  skipUserMessage?: boolean
  dequeueNextQueuedRun: (socket: Socket, sessionId: string, fallbackProfile?: string) => void
}): Promise<boolean> {
  const { nsp, socket, data, profile, sessionMap, skipUserMessage = false, dequeueNextQueuedRun } = args
  if (!isJellyWebHostedMode() || !data.session_id) return false

  const accountId = hostedAccountIdFromUsername(String(socket.data.user?.username ?? ''))
  if (!accountId) return false

  const sessionId = data.session_id
  const input = contentBlocksToString(data.input).trim()
  if (!input) return false

  const displayInput = data.display_input === undefined ? data.input : data.display_input
  const displayText = displayInput == null ? '' : contentBlocksToString(displayInput)
  const displayRole = data.display_role === 'command' ? 'command' : 'user'
  const runId = `hosted_chat_${randomUUID()}`
  const now = Math.floor(Date.now() / 1000)
  const state = sessionMap.get(sessionId) ?? { messages: [], isWorking: false, events: [], queue: [] }
  sessionMap.set(sessionId, state)

  state.isWorking = true
  state.isAborting = false
  state.events = []
  state.profile = profile
  state.source = 'cli'
  state.activeRunMarker = runId
  state.runId = runId
  socket.join(`session:${sessionId}`)

  const emit = (event: string, payload: any) => {
    const tagged = { ...payload, session_id: sessionId }
    nsp.to(`session:${sessionId}`).emit(event, tagged)
    if (!nsp.adapter.rooms.get(`session:${sessionId}`)?.size && socket.connected) socket.emit(event, tagged)
  }

  if (!getSession(sessionId)) {
    const preview = extractTextForPreview(displayInput ?? data.input).replace(/[\r\n]/g, ' ').substring(0, 100)
    createSession({ id: sessionId, profile, source: 'cli', title: preview })
  }

  if (!skipUserMessage && displayInput !== null) {
    const userMessage = {
      id: state.messages.length + 1,
      session_id: sessionId,
      runMarker: runId,
      role: displayRole,
      content: displayText,
      timestamp: now,
    }
    state.messages.push(userMessage)
    const messageId = addMessage({ session_id: sessionId, role: displayRole, content: displayText, timestamp: now })
    const peerTarget = data.peerExcludeSocketId
      ? nsp.to(`session:${sessionId}`).except(data.peerExcludeSocketId)
      : socket.to(`session:${sessionId}`)
    peerTarget.emit('run.peer_user_message', {
      event: 'run.peer_user_message',
      session_id: sessionId,
      message: { id: data.queue_id || messageId, role: displayRole, content: displayText, timestamp: now },
    })
  }

  emit('run.started', { event: 'run.started', run_id: runId })
  logger.info('[chat-run-socket] hosted cloud chat started for account %s session %s', accountId, sessionId)

  try {
    const reply = await cloudChat(accountId, toChatHistory(state.messages))
    const assistantTimestamp = Math.floor(Date.now() / 1000)
    const assistantMessage = {
      id: state.messages.length + 1,
      session_id: sessionId,
      runMarker: runId,
      role: 'assistant',
      content: reply,
      timestamp: assistantTimestamp,
      finish_reason: 'stop',
    }
    state.messages.push(assistantMessage)
    addMessage({
      session_id: sessionId,
      role: 'assistant',
      content: reply,
      timestamp: assistantTimestamp,
      finish_reason: 'stop',
    })
    updateSessionStats(sessionId)
    emit('message.delta', { event: 'message.delta', run_id: runId, delta: reply, output: reply })
    emit('run.completed', {
      event: 'run.completed',
      run_id: runId,
      output: reply,
      result: { final_response: reply },
      queue_remaining: state.queue.length,
    })
  } catch (error) {
    const message = errorMessage(error)
    logger.warn(error, '[chat-run-socket] hosted cloud chat failed for account %s session %s', accountId, sessionId)
    emit('run.failed', { event: 'run.failed', run_id: runId, error: message, queue_remaining: state.queue.length })
  } finally {
    state.runId = undefined
    state.activeRunMarker = undefined
    state.events = []
    state.profile = state.queue.length > 0 ? state.queue[0]?.profile || profile : undefined
    state.source = state.queue.length > 0 ? state.queue[0]?.source : state.source
    state.isWorking = state.queue.length > 0
    if (state.queue.length > 0) dequeueNextQueuedRun(socket, sessionId, profile)
  }

  return true
}
