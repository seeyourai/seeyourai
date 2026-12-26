// Signing in, or adding, a Claude account of this computer for its owner, who is at another one (docs/WORKERS.md, "Several Claude
// accounts on one computer"). The sign-in is Claude Code's own (claude-login.ts), run here on that account's folder. What leaves
// this computer is the link, how it stands and, once done, a masked name: never the code, what the command said, or anything of the sign-in.
//
// One at a time. Each has an id its starter made up, and only that id answers or ends it. A new start ends the one before. It ends by
// itself after ten minutes, and with `end()`, which leaves no process.

import { maskAccount } from './accounts.ts'
import { type AccountStatusOpts, forgetAccountStatus, loginOf } from './claude-account-status.ts'
import { addClaudeAccount, checkAccountFolder, type ClaudeAccount, ClaudeAccountError, claudeAccounts, MAX_CLAUDE_ACCOUNTS } from './claude-accounts.ts'
import type { ClaudeLogin, LoginDeps } from './claude-login.ts'
import type { SignInOrder, SignInReport } from './types.ts'

/** How long one step waits for a link, or for what came of a code, before it says how it stands: the page then looks again. */
const WAIT_MS = 15_000

export type SignInRefused = 'unknown' | 'name' | 'full' | 'ended' | 'failed'
export interface AccountSignIns {
  run(order: SignInOrder): Promise<{ ok: true; report: SignInReport } | { ok: false; why: SignInRefused }>
  /** This computer no longer takes them: the one going on ends, and none is started. */
  end(): void
}

interface SignIn { id: string; account: ClaudeAccount; login: ClaudeLogin; /** Set when it is over: who signed in, when somebody did. */ over: Promise<SignInReport['who'] | null> }

export function accountSignIns(o: AccountStatusOpts & {
  /** An account was added or signed in. */
  changed: () => void
  /** Tests: a made-up Claude Code. */
  login?: LoginDeps & { waitMs?: number }
}): AccountSignIns {
  let current: SignIn | null = null
  let stopped = false

  const accountOf = (order: Extract<SignInOrder, { do: 'start' }>): ClaudeAccount | SignInRefused => {
    try {
      const all = claudeAccounts(o.home)
      if ('add' in order) {
        if (all.length >= MAX_CLAUDE_ACCOUNTS) return 'full'
        try { return addClaudeAccount(o.home, order.add || undefined) } catch (e) { if (e instanceof ClaudeAccountError) return 'name'; throw e }
      }
      const a = all.find(x => x.id === order.account)
      if (!a) return 'unknown'
      checkAccountFolder(a)
      return a
    } catch (e) { return e instanceof ClaudeAccountError ? 'unknown' : 'failed' }
  }

  const over = async (a: ClaudeAccount, login: ClaudeLogin): Promise<SignInReport['who'] | null> => {
    while (login.busy) await login.changed(60_000)
    if (login.state().state !== 'done') return null
    const s = await login.status(true).catch(() => null)
    forgetAccountStatus(o.home, a)
    o.changed()
    return s?.loggedIn === true ? { account: s.account ? maskAccount(s.account) : null, plan: s.plan ?? null } : null
  }

  const report = async (s: SignIn): Promise<{ ok: true; report: SignInReport }> => {
    const until = performance.now() + (o.login?.waitMs ?? WAIT_MS)
    for (let left; ['starting', 'checking'].includes(s.login.state().state) && (left = until - performance.now()) > 0;) await s.login.changed(left)
    const who = s.login.busy ? null : await s.over
    const { state, url, problem, detail, endsAt } = s.login.state()
    return {
      ok: true, report: {
        login: s.id, account: { id: s.account.id, name: s.account.name }, state,
        ...(state === 'waiting' && url ? { url } : {}), ...(problem ? { problem } : {}), ...(detail ? { detail } : {}),
        ...(endsAt !== undefined ? { leftMs: Math.max(0, endsAt - (o.login?.now ?? Date.now)()) } : {}), ...(who ? { who } : {}),
      },
    }
  }

  return {
    run: async order => {
      if (order.do !== 'start') {
        // Another id is an old page: it neither answers nor ends the one going on now.
        if (current?.id !== order.login) return { ok: false, why: 'ended' }
        if (order.do === 'cancel') current.login.cancel()
        // Not waiting for one any more (its time ran out): how it stands says so.
        if (order.do === 'code') current.login.code(order.code)
        return report(current)
      }
      // A sandboxed test run never starts the real Claude Code of this machine.
      if (stopped || (process.env.SEEYOURAI_TEST_SANDBOX === '1' && !o.login)) return { ok: false, why: 'failed' }
      current?.login.cancel()
      current = null
      const account = accountOf(order)
      if (typeof account === 'string') return { ok: false, why: account }
      if ('add' in order) o.changed()
      const login = loginOf(o, account, { env: o.env, ...(o.userHome ? { home: o.userHome } : {}), elsewhere: true, takesOver: true, ...o.login })
      const mine: SignIn = { id: order.login, account, login, over: Promise.resolve(null) }
      current = mine
      const begun = login.start()
      mine.over = over(account, login)
      if ((await begun).refused) return { ok: false, why: 'failed' }
      return report(mine)
    },
    end: () => { stopped = true; current?.login.cancel() },
  }
}
