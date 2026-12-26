// The owner signs in, or adds, a Claude account on a worker from the PRIMARY's page (docs/WORKERS.md, "Several Claude accounts on
// one computer").
//
//   POST /api/workers/<name>/claude-login
//     {do: 'start', account} or {do: 'start', add: '<name>'}   → a new sign-in, which ends any other there
//     {do: 'code', login, code} · {do: 'look', login} · {do: 'cancel', login}
//   answers {login, account, view, who?}: how that sign-in stands
//
// Each is one order over the signed command channel, and the worker's answer goes straight into the reply to the page. The link and
// the code pass through this computer's memory and are kept nowhere: no file, log line or command holds them (worker-commands.ts).
// Only the owner's own signed-in session with sign-in required gets in, which leaves out agents, clones, jobs, members, lesser
// devices, other computers and any program here that only calls the API.

import { randomBytes } from 'node:crypto'
import { authDir, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import type { SignInAnswer } from '../ai-setup/view.ts'
import { checkCode, parseSignInOrder } from '../ai-setup/validate.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { body, type JobRouteOpts } from './job-route-kit.ts'
import { commandErrorWords } from './worker-command-words.ts'
import { isCommandFinal } from './worker-commands.ts'
import { loadWorkers, WORKER_NAME_RE } from './worker-tokens.ts'

/** How long the page's request waits for the worker (lib/core/hold-timeout.ts holds it open a little longer). */
const ANSWER_MS = 45_000
const BODY_MAX = 16_384

/** Null = not its path. */
export async function claudeSignInDoor(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts, home: string): Promise<Response | null> {
  const m = /^\/api\/workers\/([^/]+)\/claude-login$/.exec(url.pathname)
  if (!m) return null
  const refused = requireOwnerSession(ctx)
  if (refused) return refused
  if (req.method !== 'POST') return no('POST only', 405)
  let name: string
  try { name = decodeURIComponent(m[1]!).trim().toLowerCase() } catch { return no('bad worker name', 400) }
  if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
  const commands = o.workerCommands
  if (!commands) return no('worker management is not available', 404)
  if (Number(req.headers.get('content-length') ?? '0') > BODY_MAX) return no('too long', 413)
  const sent = await body(req)
  if (sent?.do === 'code') {
    // Said here, in the words the page always uses, and not sent at all.
    const c = checkCode(sent.code)
    if ('error' in c) return no(c.error, 400)
  }
  // The id of a new sign-in is made here, never taken from the page.
  const order = parseSignInOrder(sent?.do === 'start' ? { ...sent, login: `s-${randomBytes(16).toString('hex')}` } : sent)
  if (!order) return no('that is not a step of a Claude sign-in', 400)

  const enrolled = (await loadWorkers(authDir(home))).workers.find(w => w.name === name)
  if (!enrolled) return no(`no worker called '${name}'`, 404)
  if (o.hidden?.({ name })) return no(`${name} is hidden here`, 409)
  const { info, connected } = await commands.cachedInfo(name, enrolled.tokenHash)
  // An older one is refused by enqueue, in words, before anything is sent.
  if (info?.commands?.includes('claude-login') && !connected) return no(awayWords(name, info.os.platform), 409, { reason: 'sign-in-away' })
  const enq = await commands.enqueue({ worker: name, kind: 'claude-login', signIn: order })
  if (!enq.ok) return no(enq.error, enq.status, enq.status === 409 ? { reason: 'sign-in-old' } : undefined)
  const { id } = enq.command
  const done = await commands.get(id, ANSWER_MS)
  // Not taken in time: withdrawn, so it does not start later with nobody there to see the link.
  const withdrawn = !done || !isCommandFinal(done.status) ? await commands.cancel(id) : false
  const report = commands.takeSignIn(id)
  if (report && report.login === order.login) {
    const { login, account, who, leftMs, ...view } = report
    const answer: SignInAnswer = { login, account, view: { ...view, ...(leftMs !== undefined ? { endsAt: (o.now ?? Date.now)() + leftMs } : {}) }, ...(who ? { who } : {}) }
    return Response.json(answer, nostore)
  }
  if (done?.status === 'failed') return no(commandErrorWords(done.error, name), done.error === 'claude_login_ended' ? 409 : 502, { reason: done.error === 'claude_login_ended' ? 'sign-in-ended' : 'sign-in-failed' })
  return no(withdrawn ? `${name} did not take this in time. Try again.` : `${name} did not answer in time.`, 504, { reason: 'sign-in-slow' })
}

/** A Mac runs its worker as the user logged in at its screen (service/daemon-service.ts), so after a restart it is away until then. */
export const awayWords = (name: string, platform: string): string =>
  `${name} is not connected now, so nothing can be signed in there.${/mac|darwin/i.test(platform) ? ' After a restart, a Mac connects only once somebody has logged in at its screen.' : ''}`
