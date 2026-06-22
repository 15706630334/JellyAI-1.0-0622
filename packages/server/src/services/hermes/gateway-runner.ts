import { spawn } from 'child_process'
import { randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { getActiveProfileDir } from './hermes-profile'
import { isJellyManagedMode } from '../jellyai/managed-mode'
import { managedChildProcessEnv } from '../jellyai/managed-env'
import { getOrCreateLocalProxySecret } from '../jellyai/device-session'
import { basename, dirname, join } from 'path'

function isHostedProfileDir(profileDir?: string): boolean {
  return !!profileDir && basename(profileDir).startsWith('jelly-web-')
}

function getOrCreateHostedProfileLocalProxySecret(profileDir: string): string {
  const envPath = join(profileDir, '.env')
  const secret = randomBytes(32).toString('hex')
  let current = ''
  try {
    current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  } catch {
    current = ''
  }
  const withoutProxySecret = current
    .split(/\r?\n/)
    .filter(line => !line.startsWith('JELLY_LOCAL_PROXY_SECRET='))
    .filter(Boolean)
  mkdirSync(dirname(envPath), { recursive: true })
  writeFileSync(envPath, `${[...withoutProxySecret, `JELLY_LOCAL_PROXY_SECRET=${secret}`].join('\n')}\n`, { mode: 0o600 })
  return secret
}

function profileLocalProxySecret(profileDir?: string): string | null {
  if (!profileDir) return null
  const envPath = join(profileDir, '.env')
  if (!existsSync(envPath) && isHostedProfileDir(profileDir)) {
    return getOrCreateHostedProfileLocalProxySecret(profileDir)
  }
  if (!existsSync(envPath)) return null
  try {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const match = trimmed.match(/^JELLY_LOCAL_PROXY_SECRET\s*=\s*(.*)$/)
      if (!match) continue
      return match[1].trim().replace(/^['"]|['"]$/g, '') || null
    }
  } catch {
    return null
  }
  if (isHostedProfileDir(profileDir)) return getOrCreateHostedProfileLocalProxySecret(profileDir)
  return null
}

export function managedGatewayProxyEnv(source: NodeJS.ProcessEnv = process.env, profileDir?: string): NodeJS.ProcessEnv {
  const port = source.PORT || '8648'
  const localProxySecret = profileLocalProxySecret(profileDir) || getOrCreateLocalProxySecret()
  return {
    JELLY_MANAGED_MODE: '1',
    JELLY_LOCAL_MODEL_PROXY_URL: `http://127.0.0.1:${port}/api/jelly/model/v1`,
    JELLY_LOCAL_PROXY_SECRET: localProxySecret,
    JELLY_CLIENT_MODEL: source.JELLY_CLIENT_MODEL || 'jelly-managed',
    GATEWAY_PROXY_URL: `http://127.0.0.1:${port}/api/jelly/channel-agent`,
    GATEWAY_PROXY_KEY: localProxySecret,
  }
}

export function buildGatewayRunEnv(
  profileDir: string,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const jellyManaged = isJellyManagedMode(source)
  return {
    ...(jellyManaged ? managedChildProcessEnv(source) : source),
    HERMES_HOME: profileDir,
    ...(jellyManaged ? managedGatewayProxyEnv(source, profileDir) : {}),
  }
}

export function startGatewayRunManaged(
  hermesBin: string,
  opts: { profileDir?: string } = {},
): { pid: number | null; reused: boolean } {
  const profileDir = opts.profileDir || getActiveProfileDir()
  const child = spawn(hermesBin, ['gateway', 'run', '--replace'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: buildGatewayRunEnv(profileDir),
  })
  child.unref()

  const pid = child.pid ?? null
  return { pid, reused: false }
}
