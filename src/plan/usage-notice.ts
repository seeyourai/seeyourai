// Mails the agents that use a Claude account on this computer when it passes 80%, and again at 95%, of its 5-hour or 7-day window.
// It only looks at readings other callers have already saved (the first account's cache, an added account's kept meter): no call
// of its own. What was told is kept in <home>/plan-usage-notices.json until the window resets.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDisabled } from '../agents/index.ts'
import { harnessOf } from '../harness/which.ts'
import { CREDIT_READING_MAX_AGE_MS, claudeAccountNow, claudeAccounts, type ClaudeAccount, keptAccountMeter } from '../ai-setup/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { alertClock, formatLocal } from '../lib/core/alert-clock.ts'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { mailAt } from '../mail/index.ts'
import { instanceOfJob, isFinal, jobsAt } from '../workers/index.ts'
import { planLimits } from './limits.ts'

const LEVELS = [95, 80]
/** Under this a window that was told about has started over (the owner can reset an account early). */
const STARTED_OVER_PCT = 40
/** Two readings of one window can name its reset a little differently. */
const SAME_RESET_MS = 10 * 60_000
const WINDOWS = [{ name: '5-hour', ms: 5 * 3_600_000 }, { name: '7-day', ms: 7 * 86_400_000 }] as const

type Reading = { pct: number; resetsAt: string | null }
type Told = { level: number; reset: number | null; until: number; told: string[] }
type Agent = { name: string; env: Record<string, string> }

/** The windows of a fresh saved reading; none when it is old or was never read. */
async function readingsOf(home: string, a: ClaudeAccount, now: number): Promise<(Reading | undefined)[]> {
  const fresh = (at: number) => now - at <= CREDIT_READING_MAX_AGE_MS
  if (a.dir === null) {
    const r = await planLimits({ home, cacheOnly: true, ttlMs: Number.POSITIVE_INFINITY })
    return r.ok && fresh(Date.parse(r.fetchedAt)) ? [r.fiveHour, r.sevenDay] : []
  }
  const kept = keptAccountMeter(home, a.id)
  if (!kept || !fresh(kept.at)) return []
  return WINDOWS.map(w => kept.meter.usage?.find(u => u.windowLabel === w.name && !u.group))
}

/**
 * Which of these agents use the account. The first account runs the always-on agents, the one new work uses now every new job and clone,
 * and any account the agents with an open clone on it. An agent with its own token, key or provider uses none of them.
 */
async function usersOf(home: string, a: ClaudeAccount, agents: Agent[], used: string | undefined): Promise<Agent[]> {
  const cloned = new Set<string>()
  for (const j of await jobsAt(home).clones()()) {
    const i = j.clone?.claudeAccount?.id === a.id && !isFinal(j.status) ? instanceOfJob(j) : null
    if (i) cloned.add(i.agent)
  }
  return agents.filter(({ name, env }) => {
    if (cloned.has(name)) return true
    if (harnessOf(env).harness.account !== 'claude-plan' || env.BOT_PROVIDER || env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_API_KEY) return false
    const folder = env.BOT_CLAUDE_CONFIG_DIR || env.CLAUDE_CONFIG_DIR
    if (folder) return folder === a.dir
    return a.dir === null || a.id === used
  })
}

export async function sendUsageNotices(o: { home: string; now?: number; log?: (line: string) => void }): Promise<void> {
  const now = o.now ?? Date.now()
  const log = o.log ?? ((line: string) => console.error(line))
  const path = join(o.home, 'plan-usage-notices.json')
  await withMachineLock(`${path}.lock`, async () => {
    const state: Record<string, Told> = await readFile(path, 'utf8').then(JSON.parse, e => {
      if (e.code === 'ENOENT') return {}
      throw e
    })
    const save = () => writeFileAtomic(path, `${JSON.stringify(state)}\n`, { mode: 0o600 })
    const agents = ((await readDeclared(botsDirOf(o.home), { sort: true, unreadable: 'skip' })) ?? []).filter(a => !isDisabled(a.env))
    const used = claudeAccountNow(o.home, now).account?.id
    for (const account of claudeAccounts(o.home)) {
      const readings = await readingsOf(o.home, account, now)
      for (const [n, window] of WINDOWS.entries()) {
        const reading = readings[n]
        if (!reading) continue
        const parsed = Date.parse(reading.resetsAt ?? '')
        const reset = Number.isFinite(parsed) ? parsed : null
        // A window whose reset has passed: the reading is of the one before.
        if (reset !== null && reset <= now) continue
        const key = `${account.id} ${window.name}`
        const was = state[key]
        if (was && (was.until <= now || reading.pct < STARTED_OVER_PCT || (was.reset !== null && reset !== null && Math.abs(reset - was.reset) > SAME_RESET_MS))) {
          delete state[key]
          await save()
        }
        const level = LEVELS.find(l => reading.pct >= l)
        if (!level) continue
        const entry = state[key] && state[key].level >= level ? state[key] : { level, reset, until: reset ?? now + window.ms, told: [] }
        for (const agent of await usersOf(o.home, account, agents, used)) {
          if (entry.told.includes(agent.name)) continue
          const resets = reading.resetsAt ? `It resets ${formatLocal(reading.resetsAt, alertClock(agent.env))}.` : 'The meter did not report a reset time.'
          const text = `The Claude account “${account.name}” has used ${Math.floor(reading.pct)}% of its ${window.name} window. ${resets}\n`
            + 'Jobs may be moved to another account. This is information, not an instruction.'
          try {
            await mailAt(o.home).tellAgent(agent.name, text, { from: 'seeyourai', subject: `Claude plan at ${level}%` })
          } catch (e) {
            log(`plan usage notice to ${agent.name} failed: ${String(e)}`)
            continue
          }
          entry.told.push(agent.name)
          state[key] = entry
          await save()
        }
      }
    }
  })
}
