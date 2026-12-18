// `seeyourai browser`: get an agent's CDP WebSocket endpoint (starting the daemon-owned
// chrome-headless-shell on demand) or stop it.
//
// Which bot: `--bot <name>`, else `BOT_NAME` from the agent's session, else the bot whose
// directory `cwd` is inside.

import { busyDaemon, daemonOwner, type DaemonOwner } from '../lib/access/daemon-proof.ts'
import { botRefs, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'
import { parseArgs } from '../lib/core/args.ts'
import { resolve } from 'node:path'

export interface BrowserCliDeps {
  home: string
  env: Record<string, string | undefined>
  cwd: string
  port?: number
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
}

export interface BrowserCliResult {
  text: string
  code: number
}

async function resolveTargetBot(flag: string | undefined, deps: BrowserCliDeps): Promise<string> {
  const roster = { seeyouraiHome: deps.home, includeDeclared: true }
  if (flag) {
    const ref = await resolveBotRef(flag, roster)
    if (!ref) throw new Error(`unknown agent '${flag}'`)
    return ref.name
  }
  if (deps.env.BOT_NAME) {
    const ref = await resolveBotRef(deps.env.BOT_NAME, roster)
    return ref?.name ?? deps.env.BOT_NAME
  }
  const cwdAbs = resolve(deps.cwd)
  const bots = await botRefs(roster)
  const match = bots.find(b => cwdAbs === resolve(b.dir) || cwdAbs.startsWith(`${resolve(b.dir)}/`))
  if (match) return match.name
  throw new Error('which agent? pass --bot <name> or run inside an agent session')
}

export async function runBrowserCli(args: readonly string[], deps: BrowserCliDeps): Promise<BrowserCliResult> {
  try {
    const parsed = parseArgs([...args], { valueFlags: ['bot', 'scale'], boolFlags: ['help', 'fit'] })
    const botFlag = parsed.values.bot
    const sub = parsed.bools.help ? 'help' : parsed.positionals[0]
    if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
      return {
        text: [
          'usage:',
          '  seeyourai browser endpoint [--bot NAME]   start (if needed) and print the CDP ws:// endpoint',
          '  seeyourai browser stop [--bot NAME]       stop the agent browser',
          '  seeyourai browser viewport WxH [--scale N] [--bot NAME]   pin the page size (the live view letterboxes it)',
          '  seeyourai browser viewport --fit [--bot NAME]             follow the viewer\'s window again',
          '  seeyourai browser status [--bot NAME]     what the live view shows: the viewer\'s size and any pinned size',
          '  seeyourai browser sites [--bot NAME]      the sites the owner signed this agent in to (names only)',
        ].join('\n'),
        code: sub ? 0 : 1,
      }
    }
    if (sub !== 'endpoint' && sub !== 'stop' && sub !== 'viewport' && sub !== 'status' && sub !== 'sites') {
      return { text: `browser: unknown subcommand '${sub}' (expected endpoint, stop, viewport, status or sites)`, code: 1 }
    }
    let viewportBody: Record<string, unknown> | null = null
    if (sub === 'viewport') {
      const parsedSize = parseViewportArgs(parsed.positionals[1], parsed.values.scale, parsed.bools.fit === true)
      if (typeof parsedSize === 'string') return { text: `browser: ${parsedSize}`, code: 1 }
      viewportBody = parsedSize
    }

    const bot = await resolveTargetBot(botFlag, deps)
    const port = deps.port ?? DEFAULT_PORT
    const checkOwner = deps.owner ?? daemonOwner
    const owner = await checkOwner(port, deps.home)
    if (owner === 'busy') return { text: `browser: ${busyDaemon(port)}`, code: 1 }
    if (owner !== 'ours') {
      return { text: 'browser: the seeyourai daemon is not running (run `seeyourai dashboard` or check `seeyourai status`)', code: 1 }
    }

    const doFetch = deps.fetch ?? fetch
    const path = `/api/bot/${encodeURIComponent(bot)}/browser/${sub}`
    const res = await doFetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      ...(viewportBody ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(viewportBody) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    })
    const body = (await res.json().catch(() => ({}))) as { wsEndpoint?: string; stopped?: boolean; error?: string; pinned?: PageSize | null; sites?: unknown; signingIn?: boolean } & Partial<ViewStatus>
    if (!res.ok) {
      return { text: `browser: ${body.error ?? `HTTP ${res.status}`}`, code: 1 }
    }
    if (sub === 'viewport') {
      return { text: body.pinned ? `pinned ${bot}'s page to ${body.pinned.width}×${body.pinned.height}${body.pinned.scale > 1 ? ` at ${body.pinned.scale}x` : ''}` : `${bot}'s page follows the viewer's window again`, code: 0 }
    }
    if (sub === 'status') return { text: statusText(bot, body), code: 0 }
    if (sub === 'sites') return { text: sitesText(bot, Array.isArray(body.sites) ? body.sites.filter((s): s is string => typeof s === 'string') : [], body.signingIn === true), code: 0 }
    if (sub === 'endpoint') {
      if (!body.wsEndpoint) return { text: 'browser: daemon did not return a wsEndpoint', code: 1 }
      return { text: body.wsEndpoint, code: 0 }
    }
    return { text: body.stopped ? `stopped browser for ${bot}` : `browser for ${bot} was not running`, code: 0 }
  } catch (err) {
    return { text: `browser: ${err instanceof Error ? err.message : String(err)}`, code: 1 }
  }
}

interface PageSize { width: number; height: number; scale: number }
interface ViewStatus {
  running: boolean
  url: string
  title: string
  viewers: number
  viewer: PageSize | null
  pinned: PageSize | null
  viewport: 'viewer' | 'pinned' | 'own'
}

const sizeText = (s: PageSize) => `${s.width}×${s.height} at ${s.scale}x`

/** `viewport` arguments → the request body, or a message saying what is wrong. */
export function parseViewportArgs(size: string | undefined, scale: string | undefined, fit: boolean): Record<string, unknown> | string {
  if (fit) return size || scale ? '--fit takes no size' : { fit: true }
  const m = /^(\d{2,5})[x×](\d{2,5})$/i.exec(size ?? '')
  if (!m) return 'give a size like 390x844, or --fit to follow the viewer'
  const body: Record<string, unknown> = { width: Number(m[1]), height: Number(m[2]) }
  if (scale !== undefined) {
    const n = Number(scale)
    if (!Number.isFinite(n) || n < 1 || n > 3) return '--scale must be a number from 1 to 3'
    body.scale = n
  }
  return body
}

/** What `seeyourai browser sites` prints: the names, and how to ask for another. */
export function sitesText(bot: string, sites: readonly string[], signingIn: boolean): string {
  const ask = 'To be signed in somewhere else, ask the owner in chat to sign you in (Browser pane, "Sign in to a site"), and show it with the canvas tool: {"action":"show","view":"browser"}.'
  const now = signingIn ? '\nThe owner is signing in to a site right now: the browser is theirs until they press Done.' : ''
  if (!sites.length) return `The owner has not signed ${bot}'s browser in to any site.${now}\n${ask}`
  return [`${bot}'s browser has sign-ins the owner made for:`, ...sites.map(s => `  ${s}`), 'A site can end a sign-in at any time: if a page asks you to sign in, ask the owner.' + now, ask].join('\n')
}

/** What `seeyourai browser status` prints: plain lines an agent can read. */
export function statusText(bot: string, st: Partial<ViewStatus>): string {
  if (!st.running) return `browser for ${bot}: not running`
  return [
    `browser for ${bot}: running${st.url ? ` at ${st.url}` : ''}`,
    `viewers: ${st.viewers ?? 0}`,
    `viewer size: ${st.viewer ? sizeText(st.viewer) : 'unknown (nobody has watched yet)'}`,
    `page size: ${st.pinned ? `pinned to ${sizeText(st.pinned)} (use --fit to follow the viewer)` : st.viewport === 'viewer' ? 'follows the viewer' : 'its own (nobody is watching)'}`,
  ].join('\n')
}
