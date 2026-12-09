// `seeyourai browser`: get an agent's CDP WebSocket endpoint (starting the daemon-owned
// chrome-headless-shell on demand) or stop it.
//
// Which bot: `--bot <name>`, else `BOT_NAME` from the agent's session, else the bot whose
// directory `cwd` is inside.

import { daemonOwner, type DaemonOwner } from '../lib/access/daemon-proof.ts'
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
    const parsed = parseArgs([...args], { valueFlags: ['bot'], boolFlags: ['help'] })
    const botFlag = parsed.values.bot
    const sub = parsed.bools.help ? 'help' : parsed.positionals[0]
    if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
      return {
        text: [
          'usage:',
          '  seeyourai browser endpoint [--bot NAME]   start (if needed) and print the CDP ws:// endpoint',
          '  seeyourai browser stop [--bot NAME]       stop the agent browser',
        ].join('\n'),
        code: sub ? 0 : 1,
      }
    }
    if (sub !== 'endpoint' && sub !== 'stop') {
      return { text: `browser: unknown subcommand '${sub}' (expected endpoint or stop)`, code: 1 }
    }

    const bot = await resolveTargetBot(botFlag, deps)
    const port = deps.port ?? DEFAULT_PORT
    const checkOwner = deps.owner ?? daemonOwner
    if ((await checkOwner(port, deps.home)) !== 'ours') {
      return { text: 'browser: the seeyourai daemon is not running (run `seeyourai dashboard` or check `seeyourai status`)', code: 1 }
    }

    const doFetch = deps.fetch ?? fetch
    const path = sub === 'endpoint' ? `/api/bot/${encodeURIComponent(bot)}/browser/endpoint` : `/api/bot/${encodeURIComponent(bot)}/browser/stop`
    const res = await doFetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    })
    const body = (await res.json().catch(() => ({}))) as { wsEndpoint?: string; stopped?: boolean; error?: string }
    if (!res.ok) {
      return { text: `browser: ${body.error ?? `HTTP ${res.status}`}`, code: 1 }
    }
    if (sub === 'endpoint') {
      if (!body.wsEndpoint) return { text: 'browser: daemon did not return a wsEndpoint', code: 1 }
      return { text: body.wsEndpoint, code: 0 }
    }
    return { text: body.stopped ? `stopped browser for ${bot}` : `browser for ${bot} was not running`, code: 0 }
  } catch (err) {
    return { text: `browser: ${err instanceof Error ? err.message : String(err)}`, code: 1 }
  }
}
