// This computer's Claude accounts on its dashboard (the Computers page): the list, adding, signing in, the order they are used
// in, on or off, their names, taking one off the list. Reading needs full access; every change needs the owner's own signed-in session,
// with sign-in required (requireOwnerSession): never an agent, a job, this machine itself or another computer.
// The sign-in is the one /setup uses (claude-login.ts), one per account, on that account's folder.

import { isOwnerSession, requireFull, requireOwnerSession } from '../access/index.ts'
import type { Route } from '../commands/route-kit.ts'
import { findHarnessBin } from '../harness/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { type AccountStatusOpts, changeClaudeAccounts, claudeAccountViews, forgetAccountStatus } from './claude-account-status.ts'
import { addClaudeAccount, checkAccountFolder, ClaudeAccountError, claudeAccounts, MAX_CLAUDE_ACCOUNTS, removeClaudeAccount, usesNextAccount } from './claude-accounts.ts'
import { ClaudeLogin } from './claude-login.ts'
import type { ClaudeAccountChange, ClaudeAccountsAnswer } from './types.ts'
import { parseAccountChange } from './validate.ts'

const PATH_RE = /^\/api\/claude-accounts(?:\/(change)|\/(first|a-[0-9a-f]{8})\/(use|remove|login|login\/code|login\/cancel|login\/clear))?$/
const BODY_MAX = 16_384

/** For the log: which accounts, never a name typed or an email. */
const changeWords = (c: ClaudeAccountChange): string => c.do === 'next' ? `use the next one when one is out: ${c.on ? 'on' : 'off'}` : c.do === 'order' ? `order ${c.ids.join(', ')}` : c.do === 'name' ? `${c.id} renamed` : c.do === 'use' ? `${c.id} is used first now` : `${c.id} switched ${c.do}`

export function claudeAccountRoutes(o: {
  home: string
  /** What runs on each added account now, in words, by account id (workers/claude-account-users.ts). */
  users: () => Promise<Record<string, string[]>>
  status?: AccountStatusOpts; login?: (dir: string) => ClaudeLogin; log?: (line: string) => void
}): Route<object> {
  const status: AccountStatusOpts = o.status ?? { home: o.home, env: process.env, claude: () => findHarnessBin('claude', process.env.PATH), now: Date.now }
  const views = claudeAccountViews(status)
  const log = o.log ?? ((line: string) => console.error(line))
  const logins = new Map<string, ClaudeLogin>()
  const loginOf = (id: string, dir: string): ClaudeLogin => {
    let l = logins.get(id)
    if (!l) logins.set(id, l = (o.login ?? (configDir => new ClaudeLogin({ configDir, takesOver: true })))(dir))
    return l
  }
  // A sign-in that just finished: what was read before it is out of date.
  const finished = new Set<string>()
  const answer = async (owner: boolean): Promise<Response> => {
    const all = claudeAccounts(o.home)
    for (const a of all) {
      const done = logins.get(a.id)?.state().state === 'done'
      if (done && !finished.has(a.id)) { forgetAccountStatus(o.home, a); finished.add(a.id) } else if (!done) finished.delete(a.id)
    }
    // Not known is left out: removing asks again, and is then refused.
    const inUse = owner ? await o.users().catch(() => null) : null
    const [accounts, emails] = await Promise.all([views(), owner ? views.emails() : undefined])
    const body: ClaudeAccountsAnswer = {
      accounts, max: MAX_CLAUDE_ACCOUNTS, next: usesNextAccount(o.home), canChange: owner,
      // The owner's own signed-in session alone sees who an account is.
      ...(emails ? { emails } : {}),
      ...(owner ? { logins: Object.fromEntries([...logins].filter(([id]) => all.some(a => a.id === id)).map(([id, l]) => [id, l.state()])) } : {}),
      ...(inUse ? { inUse } : {}),
    }
    return Response.json(body, nostore)
  }

  return async (req, url, ctx) => {
    const m = PATH_RE.exec(url.pathname)
    if (!m) return null
    const [, changes, id, what] = m
    if (!id && !changes && req.method === 'GET') {
      const refused = requireFull(ctx.access)
      if (refused) return refused
      try { return await answer(isOwnerSession(ctx) && ctx.signIn === true) } catch (e) { return no(e instanceof ClaudeAccountError ? e.message : 'the Claude accounts could not be read', 500) }
    }
    if (req.method !== 'POST') return no(id || changes ? 'POST only' : 'GET or POST', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    if (Number(req.headers.get('content-length') ?? '0') > BODY_MAX) return no('too long', 413)
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return no('that is not a request', 400)
    const change = async (c: ClaudeAccountChange): Promise<Response> => {
      const r = await changeClaudeAccounts(status, c)
      if (!r.ok) return no(r.error, r.why === 'unknown' ? 404 : 409)
      log(`daemon: CLAUDE ACCOUNTS changed by the owner: ${changeWords(c)}`)
      return answer(true)
    }
    try {
      if (changes) {
        const c = parseAccountChange(body)
        return c ? await change(c) : no('that is not a change to the Claude accounts', 400)
      }
      if (!id) {
        const a = addClaudeAccount(o.home, body.name)
        log(`daemon: CLAUDE ACCOUNT ${a.name} (${a.id}) added by the owner`)
        return await answer(true)
      }
      const a = claudeAccounts(o.home).find(x => x.id === id)
      if (!a) return no('there is no such Claude account on this computer', 404)
      if (what === 'use') return await change({ do: 'use', id })
      if (what === 'remove') {
        // A clone keeps its conversation in the account's folder and finds it by this list.
        const using = a.dir !== null && !a.primary ? (await o.users())[id] ?? [] : []
        if (using.length) return no(`${a.name} is still used by ${using.join(' and ')}: end that, or wait until it has ended, then remove the account`, 409)
        removeClaudeAccount(o.home, id)
        logins.get(id)?.cancel()
        logins.delete(id)
        forgetAccountStatus(o.home, a)
        log(`daemon: CLAUDE ACCOUNT ${a.name} (${a.id}) taken off the list by the owner; its folder stays`)
        return await answer(true)
      }
      // This computer's own sign-in has its page, which agents' trouble links to as well.
      if (a.dir === null) return no('sign in to this account on the setup page', 409)
      checkAccountFolder(a)
      const login = loginOf(id, a.dir)
      if (what === 'login') {
        const r = await login.start()
        if (r.refused) return no(r.refused, 409)
      } else if (what === 'login/code') {
        const r = login.code(body.code)
        if (r.error) return no(r.error, r.status ?? 400)
      } else if (what === 'login/cancel') login.cancel()
      else login.clear()
      return Response.json({ login: login.state() }, nostore)
    } catch (e) {
      return e instanceof ClaudeAccountError ? no(e.message, 409) : no('that did not work: see the dashboard log', 500)
    }
  }
}
