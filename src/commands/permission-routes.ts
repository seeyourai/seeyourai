// A bot's tool permission prompts, answered from the dashboard's chat (channels/web/permissions.ts
// asks, src/lib/channels/permission-log.ts is the file both sides share).
//
//   GET  /api/bot/<bot>/permissions                 the prompts waiting, and the newest 20 of all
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
  appendPermissionLine, foldPermissions, MAX_LABEL, pendingAndRecent, PERMISSIONS_FILE, PID_RE, readTail,
  type Behavior, type PermissionRecord,
} from '../lib/channels/permission-log.ts'
import { authDir, digest, loadAuth } from '../lib/access/auth-store.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'
import { chatDir } from './chat.ts'
import { errorText, homeOf, knownBots, no, nostore, ownerSessionRefusal, requireOwnerSession, type RouteCtx } from './route-kit.ts'
import { statSync } from 'fs'

export interface PermissionRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  now?: () => Date
}

const LIST_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/permissions$/
const ANSWER_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/permissions\/([^/]+)\/answer$/
/** Answers a minute, across every bot: plenty for a person, a ceiling for anything else. */
const ANSWERS_PER_MINUTE = 30

/** The file's folded state, read again only when its size or time moves (a poll every few seconds is then a stat). */
const cache = new Map<string, { sig: string; records: PermissionRecord[] }>()
function recordsOf(file: string): PermissionRecord[] {
  let sig = 'none'
  try {
    const st = statSync(file)
    sig = `${st.size}:${st.mtimeMs}:${st.ino}`
  } catch { /* no file: no prompts */ }
  const hit = cache.get(file)
  if (hit?.sig === sig) return hit.records
  const records = sig === 'none' ? [] : foldPermissions(readTail(file))
  cache.set(file, { sig, records })
  return records
}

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

  return async function permissionRoutes(req: Request, url: URL, ctx: RouteCtx): Promise<Response | null> {
    const list = LIST_RE.exec(url.pathname)
    const answer = list ? null : ANSWER_RE.exec(url.pathname)
    if (!list && !answer) return null

    if (list && req.method === 'GET' && ownerSessionRefusal(ctx) === 'sign-in-off') {
      // Nothing about the prompts: only why this page cannot answer them.
      return Response.json({ available: false, reason: 'sign-in-off', pending: [], recent: [] }, nostore)
    }
    const denied = requireOwnerSession(ctx)
    if (denied) return denied

    const home = homeOf(o)
    try {
      const ref = await resolveBotRef((list ?? answer)![1]!, knownBots(o))
      if (!ref) return no('unknown bot', 404)
      const file = join(chatDir(home, ref.name), PERMISSIONS_FILE)

      if (list) {
        if (req.method !== 'GET') return no('GET only', 405)
        return Response.json({ available: true, bot: ref.name, ...pendingAndRecent(recordsOf(file)) }, nostore)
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
      cache.delete(file)
      const rec = foldPermissions(readTail(file)).find(r => r.pid === pid)
      if (!rec) return no('no such prompt', 404)
      if (rec.state !== 'pending') {
        return no(rec.state === 'closed' ? 'closed: the bot restarted or asked again' : 'already answered', 409, { state: rec.state, ...(rec.behavior ? { behavior: rec.behavior } : {}) })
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
