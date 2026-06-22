import Router from '@koa/router'
import { Readable } from 'stream'
import { randomBytes } from 'crypto'
import {
  activateCurrentDeviceWithLicenseKey,
  activateDevice,
  cloudFetch,
  cloudFetchForLocalProxySecret,
  hostedCloudFetch,
  loginWithHostedLicenseKey,
  loginWithLicenseKey,
  logoutCloudSession,
  logoutHostedCloudSession,
  resetLocalDeviceBinding,
} from '../../services/jellyai/device-session'
import { createUser, findUserByUsername, updateUser } from '../../db/hermes/users-store'
import { issueUserJwt } from '../../middleware/user-auth'
import { listProfileNamesFromDisk } from '../../services/hermes/hermes-profile'
import { ensureHostedProfile } from '../../services/jellyai/hosted-profile'
import { hostedAccountIdFromUsername, hostedUsername, isJellyWebHostedMode } from '../../services/jellyai/web-hosted-mode'

function error(ctx: any, err: unknown) {
  const code = err instanceof Error ? err.message : 'JELLY_GATEWAY_ERROR'
  ctx.status = [
    'DEVICE_ACTIVATION_REQUIRED',
    'HOSTED_SESSION_REQUIRED',
    'INVALID_LICENSE',
    'INVALID_REFRESH_TOKEN',
    'UNAUTHORIZED_LOCAL_PROXY',
  ].includes(code) ? 401 : 502
  ctx.body = { code, error: code }
}

function localProxySecret(ctx: any): string {
  const header = String(ctx.headers.authorization ?? '')
  return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
}

function channelAgentMessage(ctx: any, content: string) {
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
  ctx.body = {
    id: `jelly-channel-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'jellyai-channel-status',
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      finish_reason: 'stop',
    }],
  }
}

function handledChannelProxyError(ctx: any, err: unknown): boolean {
  if (!String(ctx.path || '').includes('/api/jelly/channel-agent/')) return false
  const code = err instanceof Error ? err.message : ''
  if (code === 'HOSTED_SESSION_REQUIRED' || code === 'DEVICE_ACTIVATION_REQUIRED') {
    channelAgentMessage(ctx, '当前 JellyAI 登录状态已失效，请先回到 JellyAI 网页端重新登录授权码，然后再发送消息。')
    return true
  }
  if (code === 'UNAUTHORIZED_LOCAL_PROXY') {
    channelAgentMessage(ctx, '当前企业微信通道授权已失效，请在 JellyAI 网页端重新保存企业微信配置后再试。')
    return true
  }
  return false
}

function hostedAccountId(ctx: any): string | null {
  if (!isJellyWebHostedMode()) return null
  return hostedAccountIdFromUsername(String(ctx.state?.user?.username ?? ''))
}

function cloudFetchForUser(ctx: any, path: string, init: RequestInit = {}) {
  const accountId = hostedAccountId(ctx)
  return accountId ? hostedCloudFetch(accountId, path, init) : cloudFetch(path, init)
}

async function proxyModel(ctx: any, endpoint: '/v1/chat/completions' | '/v1/responses') {
  const secret = localProxySecret(ctx)
  if (!secret) {
    ctx.status = 401
    ctx.body = { code: 'UNAUTHORIZED_LOCAL_PROXY', error: 'Unauthorized local proxy request.' }
    return
  }
  try {
    const response = await cloudFetchForLocalProxySecret(secret, endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ctx.headers['x-request-id'] ? { 'X-Request-Id': String(ctx.headers['x-request-id']) } : {}),
        ...(ctx.headers['x-jelly-skill-id'] ? { 'X-Jelly-Skill-Id': String(ctx.headers['x-jelly-skill-id']) } : {}),
        ...(ctx.headers['x-jelly-agent-id'] ? { 'X-Jelly-Agent-Id': String(ctx.headers['x-jelly-agent-id']) } : {}),
      },
      body: JSON.stringify(ctx.request.body ?? {}),
    })
    ctx.status = response.status
    ctx.set('Content-Type', response.headers.get('content-type') || 'application/json')
    const requestId = response.headers.get('x-jelly-request-id')
    if (requestId) ctx.set('X-Jelly-Request-Id', requestId)
    const selectedModel = response.headers.get('x-jelly-model')
    if (selectedModel) ctx.set('X-Jelly-Model', selectedModel)
    const creditsCost = response.headers.get('x-jelly-credits-cost')
    if (creditsCost) ctx.set('X-Jelly-Credits-Cost', creditsCost)
    ctx.body = response.body ? Readable.fromWeb(response.body as any) : null
  } catch (err) {
    if (handledChannelProxyError(ctx, err)) return
    error(ctx, err)
  }
}

async function proxyCloudFacade(ctx: any, endpoint: '/api/jelly/chat' | '/api/jelly/agent/run' | '/api/jelly/skills/run') {
  try {
    const response = await cloudFetchForUser(ctx, endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ctx.request.body ?? {}),
    })
    ctx.status = response.status
    ctx.set('Content-Type', response.headers.get('content-type') || 'application/json')
    const requestId = response.headers.get('x-jelly-request-id')
    if (requestId) ctx.set('X-Jelly-Request-Id', requestId)
    const selectedModel = response.headers.get('x-jelly-model')
    if (selectedModel) ctx.set('X-Jelly-Model', selectedModel)
    const creditsCost = response.headers.get('x-jelly-credits-cost')
    if (creditsCost) ctx.set('X-Jelly-Credits-Cost', creditsCost)
    ctx.body = response.body ? Readable.fromWeb(response.body as any) : null
  } catch (err) {
    error(ctx, err)
  }
}

async function pipeCloudResponse(ctx: any, response: Response) {
  ctx.status = response.status
  ctx.set('Content-Type', response.headers.get('content-type') || 'application/json')
  const requestId = response.headers.get('x-jelly-request-id')
  if (requestId) ctx.set('X-Jelly-Request-Id', requestId)
  ctx.body = response.body ? Readable.fromWeb(response.body as any) : null
}

async function proxyCloudJson(ctx: any, endpoint: string, method = ctx.method) {
  try {
    const hasBody = !['GET', 'HEAD'].includes(String(method).toUpperCase())
    const response = await cloudFetchForUser(ctx, endpoint, {
      method,
      headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
      body: hasBody ? JSON.stringify(ctx.request.body ?? {}) : undefined,
    })
    await pipeCloudResponse(ctx, response)
  } catch (err) {
    error(ctx, err)
  }
}

async function proxyCloudMultipart(ctx: any, endpoint: string) {
  try {
    const headers: Record<string, string> = {}
    const contentType = ctx.headers['content-type']
    if (contentType) headers['Content-Type'] = String(contentType)
    const init = {
      method: 'POST',
      headers,
      body: ctx.req as any,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' }
    const response = await cloudFetchForUser(ctx, endpoint, init)
    await pipeCloudResponse(ctx, response)
  } catch (err) {
    error(ctx, err)
  }
}

export const jellyCloudPublicRoutes = new Router()
jellyCloudPublicRoutes.post('/api/jelly/model/v1/chat/completions', ctx => proxyModel(ctx, '/v1/chat/completions'))
jellyCloudPublicRoutes.post('/api/jelly/model/v1/responses', ctx => proxyModel(ctx, '/v1/responses'))
jellyCloudPublicRoutes.post('/api/jelly/channel-agent/v1/chat/completions', ctx => proxyModel(ctx, '/v1/chat/completions'))
jellyCloudPublicRoutes.post('/api/jelly/cloud/license-login', async (ctx) => {
  try {
    const licenseKey = String((ctx.request.body as any)?.licenseKey ?? '').trim()
    if (!licenseKey) {
      ctx.status = 400
      ctx.body = { code: 'LICENSE_KEY_REQUIRED', error: 'licenseKey is required.' }
      return
    }
    const hosted = isJellyWebHostedMode()
    const hostedSession = hosted ? await loginWithHostedLicenseKey(licenseKey) : null
    if (!hostedSession) {
      // A local JellyAI install must be activated during license login so
      // unattended channel runs (WeCom, cron, etc.) can call the cloud gateway.
      await activateCurrentDeviceWithLicenseKey(licenseKey)
      await loginWithLicenseKey(licenseKey)
    } else {
      // Hosted web sessions also need a local device session for unattended
      // channel runs when the browser session file is missing or expires.
      try {
        await activateCurrentDeviceWithLicenseKey(licenseKey)
      } catch (err) {
        if (!(err instanceof Error) || err.message !== 'DEVICE_TENANT_MISMATCH') throw err
        await resetLocalDeviceBinding()
        await activateCurrentDeviceWithLicenseKey(licenseKey)
      }
    }
    const username = hostedSession ? hostedUsername(hostedSession.accountId) : 'jellyai-user'
    const profiles = hostedSession
      ? [await ensureHostedProfile(hostedSession.accountId, hostedSession.localProxySecret)]
      : listProfileNamesFromDisk()
    const defaultProfile = hostedSession
      ? profiles[0]
      : profiles.includes('default') ? 'default' : profiles[0]
    let user = findUserByUsername(username)
    if (!user) {
      user = createUser({
        username,
        password: randomBytes(32).toString('hex'),
        role: 'admin',
        profiles,
        defaultProfile,
      })
    } else {
      user = updateUser({
        userId: user.id,
        status: 'active',
        profiles,
        defaultProfile,
      })
    }
    if (!user) throw new Error('LOCAL_JELLY_USER_CREATE_FAILED')
    ctx.body = { token: await issueUserJwt(user) }
  } catch (err) {
    error(ctx, err)
  }
})

export const jellyCloudProtectedRoutes = new Router()
jellyCloudProtectedRoutes.post('/api/jelly/cloud/device-activate', async (ctx) => {
  try {
    const body = ctx.request.body as any
    const licenseKey = String(body?.licenseKey ?? '').trim()
    const deviceId = String(body?.deviceId ?? '').trim()
    if (!licenseKey || !deviceId) {
      ctx.status = 400
      ctx.body = { code: 'LICENSE_KEY_AND_DEVICE_ID_REQUIRED', error: 'licenseKey and deviceId are required.' }
      return
    }
    await activateDevice({ licenseKey, deviceId, deviceName: String(body?.deviceName ?? '').trim() || undefined })
    ctx.body = { success: true }
  } catch (err) {
    error(ctx, err)
  }
})

jellyCloudProtectedRoutes.get('/api/jelly/cloud/me', async (ctx) => {
  try {
    const response = await cloudFetchForUser(ctx, '/api/jelly/me')
    ctx.status = response.status
    ctx.body = await response.json()
  } catch (err) {
    error(ctx, err)
  }
})

jellyCloudProtectedRoutes.post('/api/jelly/cloud/logout', async (ctx) => {
  const accountId = hostedAccountId(ctx)
  if (accountId) await logoutHostedCloudSession(accountId)
  else await logoutCloudSession()
  ctx.body = { success: true }
})

jellyCloudProtectedRoutes.post('/api/jelly/chat', ctx => proxyCloudFacade(ctx, '/api/jelly/chat'))
jellyCloudProtectedRoutes.post('/api/jelly/agent/run', ctx => proxyCloudFacade(ctx, '/api/jelly/agent/run'))
jellyCloudProtectedRoutes.post('/api/jelly/skills/run', ctx => proxyCloudFacade(ctx, '/api/jelly/skills/run'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/knowledge-bases', ctx => proxyCloudJson(ctx, '/api/jelly/knowledge-bases', 'GET'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/knowledge-bases', ctx => proxyCloudJson(ctx, '/api/jelly/knowledge-bases', 'POST'))
jellyCloudProtectedRoutes.patch('/api/jelly/cloud/knowledge-bases/:kbId', ctx => proxyCloudJson(ctx, `/api/jelly/knowledge-bases/${encodeURIComponent(ctx.params.kbId)}`, 'PATCH'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/knowledge-bases/:kbId/documents', ctx => proxyCloudJson(ctx, `/api/jelly/knowledge-bases/${encodeURIComponent(ctx.params.kbId)}/documents`, 'GET'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/knowledge-bases/:kbId/documents', ctx => proxyCloudMultipart(ctx, `/api/jelly/knowledge-bases/${encodeURIComponent(ctx.params.kbId)}/documents`))
jellyCloudProtectedRoutes.delete('/api/jelly/cloud/documents/:documentId', ctx => proxyCloudJson(ctx, `/api/jelly/documents/${encodeURIComponent(ctx.params.documentId)}`, 'DELETE'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/documents/:documentId/reindex', ctx => proxyCloudJson(ctx, `/api/jelly/documents/${encodeURIComponent(ctx.params.documentId)}/reindex`, 'POST'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/rag/query', ctx => proxyCloudJson(ctx, '/api/jelly/rag/query', 'POST'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/customer-service/chat', ctx => proxyCloudJson(ctx, '/api/jelly/customer-service/chat', 'POST'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/customer-followup/leads', ctx => proxyCloudJson(ctx, '/api/jelly/customer-followup/leads', 'GET'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/customer-followup/leads/:leadId', ctx => proxyCloudJson(ctx, `/api/jelly/customer-followup/leads/${encodeURIComponent(ctx.params.leadId)}`, 'GET'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/wecom/channels', ctx => proxyCloudJson(ctx, '/api/jelly/wecom/channels', 'GET'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/wecom/bind-tokens', ctx => proxyCloudJson(ctx, '/api/jelly/wecom/bind-tokens', 'POST'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/wecom/channels', ctx => proxyCloudJson(ctx, '/api/jelly/wecom/channels', 'POST'))
jellyCloudProtectedRoutes.patch('/api/jelly/cloud/wecom/channels/:channelId', ctx => proxyCloudJson(ctx, `/api/jelly/wecom/channels/${encodeURIComponent(ctx.params.channelId)}`, 'PATCH'))
jellyCloudProtectedRoutes.delete('/api/jelly/cloud/wecom/channels/:channelId', ctx => proxyCloudJson(ctx, `/api/jelly/wecom/channels/${encodeURIComponent(ctx.params.channelId)}`, 'DELETE'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/wecom/channels/:channelId/test', ctx => proxyCloudJson(ctx, `/api/jelly/wecom/channels/${encodeURIComponent(ctx.params.channelId)}/test`, 'POST'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/wecom/push', ctx => proxyCloudJson(ctx, '/api/jelly/wecom/push', 'POST'))
jellyCloudProtectedRoutes.get('/api/jelly/cloud/tickets', ctx => proxyCloudJson(ctx, '/api/jelly/tickets', 'GET'))
jellyCloudProtectedRoutes.post('/api/jelly/cloud/tickets', ctx => proxyCloudJson(ctx, '/api/jelly/tickets', 'POST'))
jellyCloudProtectedRoutes.patch('/api/jelly/cloud/tickets/:ticketId', ctx => proxyCloudJson(ctx, `/api/jelly/tickets/${encodeURIComponent(ctx.params.ticketId)}`, 'PATCH'))
jellyCloudProtectedRoutes.delete('/api/jelly/cloud/tickets/:ticketId', ctx => proxyCloudJson(ctx, `/api/jelly/tickets/${encodeURIComponent(ctx.params.ticketId)}`, 'DELETE'))
