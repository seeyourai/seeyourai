// What is left of the plan of each Claude cloud account. Claude's cloud gives no meter, so it is read through the sign-in on this
// computer with the account's email, by the meter the computer's own Claude accounts use, and kept in <home>/cloud/credit.json for
// the pages and the terminal. The runner starts a reading and never waits for it. No email, no such sign-in or no answer: the
// credit is not known, and nothing is held for it.

import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ACCOUNT_READ_TTL_MS, claudeAccountDetails, keptAccountMeter } from '../../ai-setup/index.ts'
import { findHarnessBin } from '../../harness/index.ts'
import type { ProviderLimitWindow } from '../../plan/view.ts'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { type CloudAccount, planEmail } from './accounts.ts'
import { creditFile, type CreditRecord, loadCredit } from './limits.ts'
import { cleanEnv, signInsHere } from './send.ts'

/** The plan of the sign-in with this email, and when it was read; null = not known. */
export type PlanReader = (email: string) => Promise<{ at: number; windows: ProviderLimitWindow[] } | null>

/** The most readings under way at once: each starts Claude Code. */
const AT_ONCE = 3
const READ_LIMIT_MS = 90_000

function readHere(home: string, now: () => number): PlanReader {
  return async email => {
    // A sandboxed test run never starts the real Claude Code of this machine.
    const bin = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : findHarnessBin('claude', process.env.PATH)
    if (!bin) return null
    const env = cleanEnv(process.env)
    const mine = (await signInsHere({ home, env, bin }, email)).mine?.a
    if (!mine) return null
    const { usage } = await claudeAccountDetails({ home, env, claude: () => bin, now }, mine)
    if (!usage) return null
    // An added account's answer may be a few minutes old; this computer's own is given only while it is current.
    const at = mine.dir === null ? now() : keptAccountMeter(home, mine.id)?.at
    return at === undefined ? null : { at, windows: usage }
  }
}

export function createCloudCredit(o: { home: string; now: () => number; log: (line: string) => void; read?: PlanReader; limitMs?: number }) {
  const read = o.read ?? readHere(o.home, o.now)
  const under = new Map<string, Promise<void>>()
  const asked = new Map<string, { email: string; at: number }>()
  // One change of the file at a time.
  let writing: Promise<unknown> = Promise.resolve()
  const change = (account: string, to: (was: CreditRecord) => CreditRecord): Promise<void> => {
    const p = writing.then(async () => {
      const all = await loadCredit(o.home)
      all[account] = to(all[account] ?? {})
      await mkdir(join(o.home, 'cloud'), { recursive: true, mode: 0o700 })
      await writeFileAtomic(creditFile(o.home), JSON.stringify(all), { mode: 0o600 })
    })
    writing = p.catch(() => {})
    return p
  }

  const readOne = async (account: string, email: string): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>(done => { timer = setTimeout(() => done(null), o.limitMs ?? READ_LIMIT_MS) })
    const got = await Promise.race([read(email).catch(() => null), late]).finally(() => clearTimeout(timer))
    await change(account, was => ({
      ...(was.email === email ? was : was.refusedUntil ? { refusedUntil: was.refusedUntil } : {}),
      email, triedAt: o.now(), ...(got ? { at: got.at, windows: got.windows } : {}),
    }))
  }

  return {
    /** Starts a reading of each account that is due one; returns at once. No account is asked more often than the meter keeps an answer. */
    refresh(accounts: readonly CloudAccount[]): void {
      for (const a of accounts) {
        const email = planEmail(a)
        if (!email || under.has(a.name) || under.size >= AT_ONCE) continue
        const last = asked.get(a.name)
        if (last?.email === email && o.now() - last.at < ACCOUNT_READ_TTL_MS) continue
        asked.set(a.name, { email, at: o.now() })
        under.set(a.name, readOne(a.name, email).catch(e => o.log(`the plan of ${a.name} was not kept: ${e instanceof Error ? e.message : String(e)}`)).finally(() => under.delete(a.name)))
      }
    },
    /** Claude refused a start for the plan. */
    refused: (account: string, until: number): Promise<void> => change(account, was => ({ ...was, refusedUntil: until })),
    async idle(): Promise<void> { await Promise.all(under.values()) },
  }
}
