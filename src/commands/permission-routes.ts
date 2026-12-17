// A bot's tool permission prompts, answered from the dashboard's chat (channels/web/permissions.ts
// asks, src/lib/channels/permission-log.ts is the file both sides share).
//
//   GET  /api/bot/<bot>/permissions                 the prompts waiting, and the newest 20 of all; `terminal` when its
//                                                   screen shows a question the channel does not carry (read only: a link).
//                                                   A prompt the transcript, or the screen, shows is no longer asked is
//                                                   closed first (permission-reconcile.ts, permission-screen.ts).
//   POST /api/bot/<bot>/permissions/<pid>/answer    { behavior: 'allow' | 'deny' }
//
// An answer runs a command on this computer, so both need the owner's own hand: a real signed-in
// session where sign-in is required (route-kit requireOwnerSession). The network alone, this
// machine, another computer and the sign-in pages are refused. Where sign-in is off the GET says
// so, with nothing else, and the page offers to turn it on.
//
// The POST is a page of ours (same Origin, and the daemon's request guard checked it too), JSON,
// for a prompt known by its random pid (never Claude Code's 5-letter id), never `allow` for a
// prompt whose input was elided (only the terminal shows all of it), and single-use:
// reading the state and appending the answer happen with nothing in between that could yield, so
// a second answer finds it answered (409). This computer's bots only.

import { join } from 'path'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import {
  appendPermissionLine, foldedFile, MAX_LABEL, pendingAndRecent, PERMISSIONS_FILE, PID_RE,
  type Behavior, type PermissionRecord,
} from '../lib/channels/permission-log.ts'
import { agentRelays } from './permission-watch.ts'
import { terminalPrompt, type TerminalPrompt } from '../lib/bot/pane-prompt.ts'
import { terminalHref } from '../lib/channels/permission-notice.ts'
import { capturePane } from '../lib/system/tmux.ts'
import { declaredBot } from './bot-lifecycle.ts'
import { reconcilePermissions } from '../lib/channels/permission-reconcile.ts'
import { closeIfScreenClear } from '../lib/channels/permission-screen.ts'
import { authDir, digest, loadAuth } from '../lib/access/auth-store.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'
import { chatDir } from './chat.ts'
import { errorText, homeOf, knownBots, no, nostore, fullSessionRefusal, requireFullSession, type RouteCtx } from './route-kit.ts'

export interface PermissionRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  now?: () => Date
  /** Where Claude Code keeps transcripts: for telling a prompt was answered elsewhere. Default: the real one. */
  projects?: string
  /** An agent's screen (null: none). Default: its tmux pane. Only read, never typed into. */
  pane?: (bot: string) => Promise<string | null>
  /** Whether the agent's harness relays prompts to a card (default: agentRelays). A terminal-only note is for one that does not. */
  relays?: (bot: string) => Promise<boolean>
}

const LIST_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/permissions$/
const ANSWER_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/permissions\/([^/]+)\/answer$/
/** Answers a minute, across every bot: plenty for a person, a ceiling for anything else. */
const ANSWERS_PER_MINUTE = 30

const recordsOf = foldedFile
/** A screen is looked at for one agent at most this often (the chat asks every few seconds). */
const PANE_TTL_MS = 5_000

/** The label of the session this request carries (its device), for "answered by". */
async function sessionLabel(req: Request, home: string): Promise<string | undefined> {
  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  if (!token) return undefined
  try {
    const auth = await loadAuth(authDir(home))
    const key = await digest(token)
    const label = Object.hasOwn(auth.sessions, key) ? auth.sessions[key]!.label : undefined
    return label ? label.slice(0, MAX_LABEL) : undefined
  } catch {
    return undefined
  }
}

/** One route set per daemon: it holds the answer rate. */
export function createPermissionRoutes(o: PermissionRouteOpts = {}) {
  const now = o.now ?? (() => new Date())
  const recentAnswers: number[] = []
  const panes = new Map<string, { at: number; found: TerminalPrompt | null }>()
  const relays = o.relays ?? ((bot: string) => agentRelays(homeOf(o), bot, o.botsDir))
  const look = o.pane ?? (async (bot: string) => { const b = await declaredBot(homeOf(o), bot, o.botsDir); return b ? capturePane(b.session, { escapes: true }) : null })

  /** The question an agent's terminal shows that this page cannot relay, or null. Read only. */
  const terminalOf = async (bot: string): Promise<{ summary: string; href: string } | null> => {
    if (await relays(bot).catch(() => true)) return null // it carries its own prompts to a card
    const t = now().getTime()
    let hit = panes.get(bot)
    if (!hit || t - hit.at >= PANE_TTL_MS) {
      hit = { at: t, found: terminalPrompt(await look(bot).catch(() => null)) }
      panes.set(bot, hit)
    }
    return hit.found ? { summary: hit.found.summary, href: terminalHref(bot) } : null
  }

  /** The records after closing what the transcript shows answered elsewhere. */
  const settle = (dir: string, botDir: string): PermissionRecord[] => {
    const records = reconcilePermissions(dir, botDir, { projects: o.projects, now })
    return records
  }

  return async function permissionRoutes(req: Request, url: URL, ctx: RouteCtx): Promise<Response | null> {
    const list = LIST_RE.exec(url.pathname)
    const answer = list ? null : ANSWER_RE.exec(url.pathname)
    if (!list && !answer) return null

    if (list && req.method === 'GET' && fullSessionRefusal(ctx) === 'sign-in-off') {
      // Nothing about the prompts: only why this page cannot answer them.
      return Response.json({ available: false, reason: 'sign-in-off', pending: [], recent: [] }, nostore)
    }
    const denied = requireFullSession(ctx)
    if (denied) return denied

    const home = homeOf(o)
    try {
      const ref = await resolveBotRef((list ?? answer)![1]!, knownBots(o))
      if (!ref) return no('unknown agent (unknown bot)', 404)
      const file = join(chatDir(home, ref.name), PERMISSIONS_FILE)

      if (list) {
        if (req.method !== 'GET') return no('GET only', 405)
        // A prompt answered in the terminal (or another channel) is closed here before it is shown as waiting.
        const waiting = recordsOf(file).some(r => r.state === 'pending' || r.state === 'answered')
        let records = waiting ? settle(chatDir(home, ref.name), ref.dir) : recordsOf(file)
        // Still waiting, but its screen shows no question any more (answered in the terminal in a way the transcript did not show).
        if (records.some(r => r.state === 'pending')) records = await closeIfScreenClear(chatDir(home, ref.name), records, () => look(ref.name), { now: () => now().getTime() })
        // A question in its terminal that no card here can carry (its harness does not relay prompts): said, with a link, never answerable here.
        const terminal = records.some(r => r.state === 'pending' || r.state === 'answered') ? null : await terminalOf(ref.name)
        return Response.json({ available: true, bot: ref.name, ...pendingAndRecent(records), ...(terminal ? { terminal } : {}) }, nostore)
      }

      if (req.method !== 'POST') return no('POST only', 405)
      // A browser always sends Origin on a POST; it must be one of our own pages.
      if (req.headers.get('origin') === null || !isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
      const site = req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') return no('not from this dashboard', 403)
      if (!/^application\/json(\s*;|$)/i.test(req.headers.get('content-type') ?? '')) return no('send JSON', 415)
      const pid = answer![2]!
      if (!PID_RE.test(pid)) return no('no such prompt', 404)
      const body = (await req.json().catch(() => null)) as { behavior?: unknown } | null
      const behavior = body?.behavior
      if (behavior !== 'allow' && behavior !== 'deny') return no('behavior must be allow or deny', 400)

      const t = now()
      while (recentAnswers.length && recentAnswers[0]! <= t.getTime() - 60_000) recentAnswers.shift()
      if (recentAnswers.length >= ANSWERS_PER_MINUTE) return no('too many answers: wait a minute', 429)
      const label = await sessionLabel(req, home)

      // From here to the append nothing yields: the read and the write are one step in this daemon.
      // A late Allow for a prompt the transcript shows answered is refused, never logged as allowed.
      const rec = reconcilePermissions(chatDir(home, ref.name), ref.dir, { projects: o.projects, now }).find(r => r.pid === pid)
      if (!rec) return no('no such prompt', 404)
      if (rec.state !== 'pending') {
        return no(rec.state === 'closed' ? 'closed: the agent restarted or asked again' : 'already answered', 409, { state: rec.state, ...(rec.behavior ? { behavior: rec.behavior } : {}) })
      }
      // Part of the input was left out (Claude Code elides the middle of a long value, or we cut it):
      // what would be allowed was never on any page, so only the terminal may allow it. Deny is fine.
      if (behavior === 'allow' && rec.elided) {
        return no('part of this was left out because it is long: allow it in the terminal, or deny it here', 422, { reason: 'elided' })
      }
      const by = { surface: 'chat' as const, ...(label ? { label } : {}), at: t.toISOString() }
      appendPermissionLine(file, { t: 'answer', pid, behavior: behavior as Behavior, by })
      recentAnswers.push(t.getTime())
      return Response.json({ ok: true, pid, behavior, answeredBy: by }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
}
