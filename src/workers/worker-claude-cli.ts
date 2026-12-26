// `seeyourai worker claude`: this computer's Claude accounts at its own terminal, for a computer nobody opens a dashboard
// page on. It signs in to the dashboard here as the owner (asOwner) and calls the same routes the page does, so what may be
// changed, and by whom, is decided in one place (ai-setup/claude-account-routes.ts).

import { accountPassed, type ClaudeAccountChange, type ClaudeAccountsAnswer, type ClaudeAccountView, type LoginView } from '../ai-setup/view.ts'

export const CLAUDE_USAGE = 'usage: seeyourai worker claude [add [name] | login <name> | use <name> | on <name> | off <name> | next on|off | remove <name>]\n  this computer\'s Claude accounts, in the order new jobs and clones use them (the owner, at its terminal)\n  use: put it first   on, off: use it or not   next: go on to the next one when one is out\n'

type Call = (path: string, data?: object, timeout?: number) => Promise<Response>
type Out = { ok: true } | { ok: false; error: string }
const PIN_TRIES = 3

const stateWords = (a: ClaudeAccountView): string => a.signedIn === null ? 'sign-in unknown' : a.signedIn ? `signed in${a.plan ? `, ${a.plan} plan` : ''}` : 'not signed in'
export const accountLine = (a: ClaudeAccountView, now = Date.now()): string => {
  const why = a.on === false || a.signedIn === false ? null : accountPassed(a, now)
  return `  ${a.primary ? '*' : ' '} ${a.name}: ${a.on === false ? 'off, ' : ''}${stateWords(a)}${why ? `, ${why}` : ''}${a.primary ? ' (new jobs and clones here use it)' : ''}`
}

export async function runClaudeAccounts(args: string[], d: {
  write: (s: string) => void
  ask: (question: string) => Promise<string>
  /** Runs `act` signed in to this computer's dashboard as the owner; `renew` asks for the PIN again when that has run out. */
  owner: (act: (call: Call, renew: () => Promise<Out>) => Promise<Out>) => Promise<Out>
  pause?: (ms: number) => Promise<void>
}): Promise<number> {
  const [verb, ...rest] = args
  const name = rest.join(' ').trim()
  if (verb !== undefined && (!['add', 'login', 'use', 'on', 'off', 'next', 'remove'].includes(verb) || (!name && verb !== 'add') || (verb === 'next' && name !== 'on' && name !== 'off'))) { d.write(CLAUDE_USAGE); return 1 }
  const pause = d.pause ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const r = await d.owner(async (call, renew) => {
    const send = async <T>(path: string, data?: object): Promise<T> => {
      const reply = await call(path, data, 60_000)
      const body = await reply.json().catch(() => null) as (T & { error?: string }) | null
      if (!reply.ok || !body) throw new Refused(body?.error ?? `the dashboard answered ${reply.status}`)
      return body
    }
    try {
      let answer = verb === 'add' ? await send<ClaudeAccountsAnswer>('/api/claude-accounts', name ? { name } : {}) : await send<ClaudeAccountsAnswer>('/api/claude-accounts')
      const added = verb === 'add' ? answer.accounts.at(-1) : undefined
      const change = async (c: ClaudeAccountChange) => { answer = await send<ClaudeAccountsAnswer>('/api/claude-accounts/change', c) }
      const find = (): ClaudeAccountView => {
        const a = added ?? answer.accounts.find(x => x.name.toLowerCase() === name.toLowerCase())
        if (!a) throw new Refused(`there is no Claude account called '${name}' here`)
        return a
      }
      if (verb === 'use' || verb === 'on' || verb === 'off') await change({ do: verb, id: find().id })
      if (verb === 'next') await change({ do: 'next', on: name === 'on' })
      if (verb === 'remove') {
        const a = find()
        answer = await send<ClaudeAccountsAnswer>(`/api/claude-accounts/${a.id}/remove`, {})
        d.write(`${a.name} is off the list. Its files stay on this computer, its sign-in included.\n`)
      }
      if (verb === 'add' || verb === 'login') {
        const a = find()
        if (a.first) throw new Refused(`${a.name} is this computer's own Claude sign-in: run seeyourai setup`)
        await signIn(a.id)
        answer = await send<ClaudeAccountsAnswer>('/api/claude-accounts')
      }
      d.write(`Claude accounts on this computer, in order:\n${answer.accounts.map(a => accountLine(a)).join('\n')}\n${answer.accounts.length > 1 ? `Use the next one when one is out: ${answer.next ? 'on' : 'off'}\n` : ''}${answer.accounts.every(a => !a.on) ? 'Every account is off: no Claude jobs and no new clones start here.\n' : ''}`)
      return { ok: true }

      async function signIn(id: string): Promise<void> {
        const path = `/api/claude-accounts/${id}/login`
        // The browser part can take longer than the owner's sign-in here counts. Looked at before each step that needs it, so a
        // code is never sent, or a cancel lost, on a sign-in that has run out.
        const look = async (): Promise<LoginView> => {
          for (let tries = 0; ; tries++) {
            const reply = await call('/api/claude-accounts', undefined, 60_000)
            const body = await reply.json().catch(() => null) as (ClaudeAccountsAnswer & { error?: string }) | null
            if (reply.ok && body?.canChange) return body.logins?.[id] ?? { state: 'failed', detail: 'the dashboard no longer has this sign-in: start again' }
            if (!reply.ok && reply.status !== 401 && reply.status !== 403) throw new Refused(body?.error ?? `the dashboard answered ${reply.status}`)
            const r = tries < PIN_TRIES ? await renew() : { ok: false as const, error: 'the dashboard did not take the sign-in' }
            if (!r.ok && (tries >= PIN_TRIES - 1 || r.error === 'sign-in cancelled')) throw new Refused(`${r.error}. The Claude sign-in was not finished; it ends by itself, and you can start a new one at any time`)
            if (!r.ok) d.write(`${r.error}\n`)
          }
        }
        // One that an earlier try left open (its terminal was closed) would refuse this one.
        await send(`${path}/cancel`, {})
        let { login } = await send<{ login: LoginView }>(path, {})
        try {
          for (;;) {
            if (login.state === 'starting' || login.state === 'checking') { await pause(1000); login = await look(); continue }
            if (login.state !== 'waiting') break
            if (login.problem) d.write(`${login.problem}\n`)
            else d.write(`Open this address in any browser and sign in to that account:\n\n${login.url}\n\n`)
            const code = (await d.ask('Paste the code it shows you (empty to stop): ')).trim()
            login = await look()
            if (login.state !== 'waiting') continue
            login = (await send<{ login: LoginView }>(code ? `${path}/code` : `${path}/cancel`, code ? { code } : {})).login
          }
        } catch (e) { await call(`${path}/cancel`, {}).catch(() => {}); throw e }
        if (login.state !== 'done') throw new Refused(login.detail ?? 'the sign-in was not finished')
        d.write(`${login.detail ?? 'Signed in.'}\n`)
      }
    } catch (e) {
      if (e instanceof Refused) return { ok: false, error: e.message }
      throw e
    }
  })
  if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
  return 0
}

class Refused extends Error {}
