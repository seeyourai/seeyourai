// The dashboard's routes for a Claude Agent SDK agent (harness/claude-sdk/program.ts): its settings, its
// status, and its transcript. Full access only, as the Telegram routes; a change needs the same
// power as writing the .env. The API key goes in (set-key) and never comes out: every answer
// says only whether one is configured, and every string in an answer is redacted.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile, type EnvRecord } from '../lib/core/env-file.ts'
import { readSdkSettings, readTranscript, removeSdkKey, SDK_QUEUE, SDK_TRANSCRIPT, type SdkPaths, SdkQueue, SdkSettingsError, setSdkKey, setSdkWorkspace } from '../harness/app.ts'
import { AGENT_INBOX, parseSdkStatus, SDK_GENERATION, SDK_STATUS, type SdkStatus, sdkStatusCurrent } from '../harness/index.ts'
import { harnessOf } from '../harness/which.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { errorText, homeOf } from './route-kit.ts'
import { requireFull, requirePower, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const SDK_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/(sdk|sdk-transcript)$/

export interface SdkRouteOpts {
  seeyouraiHome?: string
  botsDir?: string
  now?: () => number
}

/** What the dashboard may see of the runner's status: redacted, and whether it is current. */
export function statusView(s: SdkStatus | undefined, generation: number | null, now: number): (SdkStatus & { current: boolean }) | null {
  if (!s) return null
  return { ...s, ...(s.error ? { error: redactSecrets(s.error) } : {}), current: sdkStatusCurrent(s, generation, now) }
}

async function declared(botsDir: string, bot: string): Promise<EnvRecord | null> {
  const text = await readFile(botEnvPath(botsDir, bot), 'utf8').catch(() => null)
  return text === null ? null : parseEnvFile(text)
}

export async function sdkRoutes(req: Request, url: URL, ctx: RouteCtx, o: SdkRouteOpts): Promise<Response | null> {
  const m = SDK_RE.exec(url.pathname)
  if (!m) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const bot = m[1]!
  const home = homeOf(o)
  const botsDir = o.botsDir ?? botsDirOf(home)
  const raw = await declared(botsDir, bot)
  if (!raw) return no(`unknown agent: ${bot} (unknown bot)`, 404)
  const botDir = declaredBotDir(home, bot, raw)
  const stateDir = join(botDir, '.watchdog')
  const paths: SdkPaths = { seeyouraiHome: home, botsDir, bot, botDir }
  const now = (o.now ?? Date.now)()

  if (m[2] === 'sdk-transcript') {
    if (req.method !== 'GET') return no('GET only', 405)
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 200))
    return Response.json({ bot, entries: readTranscript(join(stateDir, SDK_TRANSCRIPT), limit) }, nostore)
  }

  const view = async () => {
    const g = Number((await readFile(join(stateDir, SDK_GENERATION), 'utf8').catch(() => '')).trim())
    const generation = Number.isFinite(g) && g > 0 ? g : null
    const status = parseSdkStatus(await readFile(join(stateDir, SDK_STATUS), 'utf8').catch(() => null))
    const fresh = (await declared(botsDir, bot)) ?? raw
    return {
      bot,
      active: harnessOf(fresh).harness.kind === 'claude-agent-sdk',
      ...(await readSdkSettings(paths)),
      status: statusView(status, generation, now),
    }
  }

  let typed = ''
  try {
    if (req.method === 'GET') return Response.json(await view(), nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const power = requirePower(ctx)
    if (power) return power
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const str = (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string) : '')
    switch (b?.action) {
      case 'set-key':
        typed = str('key')
        await setSdkKey(paths, typed)
        break
      case 'remove-key':
        await removeSdkKey(paths)
        break
      case 'workspace':
        await setSdkWorkspace(paths, str('id'))
        break
      case 'retry': {
        if (harnessOf((await declared(botsDir, bot)) ?? raw).harness.kind !== 'claude-agent-sdk') return no('this agent is not on the Claude Agent SDK', 409)
        const n = new SdkQueue(join(stateDir, SDK_QUEUE), join(stateDir, AGENT_INBOX)).retry()
        return Response.json({ ok: true, retried: n, ...(await view()) }, nostore)
      }
      default:
        return no('action must be one of: set-key, remove-key, workspace, retry', 400)
    }
    return Response.json({ ok: true, restart: true, ...(await view()) }, nostore)
  } catch (e) {
    // An error never carries the key back, even one that quotes it.
    return no(redactSecrets(errorText(e), [typed]), e instanceof SdkSettingsError ? e.status : 500)
  }
}
