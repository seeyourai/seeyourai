// The owner's changes to a Claude cloud account, as POSTs under its worker name (a worker's own name holds no dot, so they never
// meet a worker's routes). Reading the accounts is part of GET /api/workers (rows.ts).
//   GET  /api/workers/cloud-sign-ins  → {emails}   the Claude sign-ins of this computer, to choose the account's email from
//   POST /api/workers/cloud.<account>/routine  {repo, address, token, label?, model?, mainNotProtected?}   add a repo, and the account with it
//   POST /api/workers/cloud.<account>/settings {maxAtOnce} (0: off), {takesJobs} or {label}
//   POST /api/workers/cloud.<account>/repo     {repo, on}      new jobs for this repo: yes or no
//   POST /api/workers/cloud.<account>/cleared  {session}       the owner archived it: off the list
//   POST /api/workers/cloud.<account>/remove
// All of them, the reading too, the owner's signed-in session only. The token comes in and never goes out: no answer, error or log line holds it.

import { requireOwnerSession, type RouteCtx } from '../../access/index.ts'
import { githubToken } from '../../lib/core/github.ts'
import { redactSecrets } from '../../lib/core/redact-secrets.ts'
import { no, nostore } from '../../lib/core/refusal.ts'
import { addCloudRoutine, changeCloudAccount, CLOUD_NAME_RE, type CloudFetch, removeCloudAccount } from './accounts.ts'
import type { CloudPlace } from './rows.ts'
import { signInEmailsHere } from './send.ts'
import { takeOffToClear } from './to-clear.ts'

export interface CloudRouteOpts extends CloudPlace {
  /** Asks GitHub about a repo, and with which sign-in; tests pass fakes. */
  fetch?: CloudFetch
  githubToken?: () => Promise<string | null>
  /** The emails this computer's Claude accounts are signed in as. */
  signInEmails?: () => Promise<string[]>
  now: number
  log: (line: string) => void
  /** The jobs of a computer that is gone end now. */
  sweep: () => Promise<unknown>
}

const PATH = /^\/api\/workers\/cloud\.([^/]+)\/(routine|settings|repo|cleared|remove)$/

export async function cloudRoutes(req: Request, url: URL, ctx: RouteCtx, o: CloudRouteOpts): Promise<Response | null> {
  if (url.pathname === '/api/workers/cloud-sign-ins') {
    if (req.method !== 'GET') return no('GET only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    return Response.json({ emails: await (o.signInEmails ?? (() => signInEmailsHere(o.home)))() }, nostore)
  }
  const m = PATH.exec(url.pathname)
  if (!m) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireOwnerSession(ctx)
  if (refused) return refused
  const name = m[1]!, what = m[2]!
  if (!CLOUD_NAME_RE.test(name)) return no('the account name is lowercase letters, digits and dashes, at most 30 (for example main)', 400)
  const raw: unknown = await req.json().catch(() => null)
  const b = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const text = (k: string) => typeof b[k] === 'string' ? b[k].trim() : ''
  const said = (line: string) => o.log(`daemon: CLAUDE CLOUD '${name}': ${line} by the owner`)

  if (what === 'routine') {
    if (!text('repo') || !text('address') || !text('token')) return no('send {repo, address, token}, and label, model and mainNotProtected if you want them', 400)
    const token = text('token')
    const r = await addCloudRoutine(o.authFolder, {
      account: name, repo: text('repo'), address: text('address'), token, ...(text('label') ? { label: text('label') } : {}), ...(text('model') ? { model: text('model') } : {}), mainNotProtected: b.mainNotProtected === true,
    }, { githubToken: await (o.githubToken ?? (async () => (await githubToken())?.token ?? null))(), fetch: o.fetch ?? fetch, now: o.now, acceptBy: 'say below that you accept that' })
    if (!r.ok) return no(redactSecrets(r.error, [token]), 409, r.acceptable ? { reason: 'branch-not-protected' } : undefined)
    said(`a repo was added${b.mainNotProtected === true ? ', its default branch not protected (accepted)' : ''}`)
    return Response.json({ ok: true }, nostore)
  }
  if (what === 'remove') {
    const gone = await removeCloudAccount(o.authFolder, name)
    if (!gone.ok) return no(gone.error, gone.status)
    said('removed')
    await o.sweep()
    return Response.json({ ok: true }, nostore)
  }
  if (what === 'cleared') {
    return await takeOffToClear(o.home, name, text('session')) ? Response.json({ ok: true }, nostore) : no('that session is not on the list', 404)
  }
  const change = what === 'repo' ? typeof b.on === 'boolean' && text('repo') ? { repo: text('repo'), on: b.on } : null
    : typeof b.takesJobs === 'boolean' ? { takesJobs: b.takesJobs } : typeof b.maxAtOnce === 'number' ? { maxAtOnce: b.maxAtOnce } : typeof b.label === 'string' ? { label: b.label } : null
  if (!change) return no(what === 'repo' ? 'send {repo, on: true | false}' : 'send {maxAtOnce}, {takesJobs} or {label}', 400)
  const r = await changeCloudAccount(o.authFolder, name, change)
  if (!r.ok) return no(r.error, r.status)
  said('takesJobs' in change ? `switched ${change.takesJobs ? 'on' : 'off'} for jobs` : 'maxAtOnce' in change ? `at most ${change.maxAtOnce} at once, set` : 'label' in change ? 'its label was changed' : `a repo was switched ${change.on ? 'on' : 'off'}`)
  return Response.json({ ok: true }, nostore)
}
