// Worker self-check (docs/WORKERS.md): right after a worker starts on a release it has not yet checked
// (an auto-update, `worker update`, or any restart onto new code), and before it claims any job, it runs a
// tiny job on its own machine through the normal job path (the same init guard and launch real jobs use).
// CI never sees a worker's real home (synced skills, a real-size brain), so only this check can.
//
//   pass  -> "self-check passed on vX", carried in the info the worker reports.
//   fail  -> the worker pauses (the existing `worker stop` pause), reports "self-check failed on vX: <why>",
//            and the primary tells the owner once. `worker start` clears the pause and checks again.
//
// Update keeps no previous build to go back to (and a worker refuses a downgrade), so a failed check
// does not roll back: it stays paused and says so. One function, ensureSelfCheck, so a later check
// (for example of the agent package) is one more step in `steps`, not another mechanism.

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { commandsDir } from './worker-commands.ts'


/** A fresh random value per check, so a reply cannot be guessed or replayed. */
export const newSelfCheckNonce = (): string => randomBytes(16).toString('hex')

/** The first 16 hex chars of the nonce's sha256: what the sandbox command prints, computed here independently. */
export const expectedSelfCheckHash = (nonce: string): string => createHash('sha256').update(nonce).digest('hex').slice(0, 16)

/**
 * The check's prompt. A pass needs the model's Bash tool to really run a command in the job sandbox:
 * the reply carries a hash of a nonce the model could only get right by running it (or computing sha256 itself, which
 * the exact-command instruction rules out in practice).
 */
export const selfCheckPrompt = (nonce: string): string =>
  `Run this exact command with your Bash tool: printf %s ${nonce} | (sha256sum 2>/dev/null || shasum -a 256) | cut -c1-16\n` +
  'Then reply with exactly: PONG <the 16 hex characters it printed>\n' +
  'If the command fails or cannot run, reply with exactly: SANDBOX-FAILED <the error message>'
export const SELF_CHECK_TIMEOUT_SEC = 120
const REASON_MAX = 200

export type SelfCheckStatus = 'running' | 'passed' | 'failed'

/** What a worker keeps and reports about its check of the release it runs. */
export interface SelfCheckRecord {
  version: string
  status: SelfCheckStatus
  /** Why it failed, one short line. */
  reason?: string
  at: number
}

export const selfCheckPath = (home: string): string => join(home, 'worker', 'self-check.json')

/** One job on this machine: did it finish, and what did it say. */
export type SelfCheckRun = (job: { prompt: string; timeoutSec: number }) => Promise<{ ok: boolean; result: string; reason?: string }>

/** Claude Code signed out or out of plan fails the job like a bad release would: say which it is, so the owner signs in instead of suspecting the release. */
const SIGNED_OUT_RE = /not (logged|signed) in|log(ged)? ?in|sign(ed)? ?in|\/login|unauthori[sz]ed|authenticat|invalid api key|\b401\b|usage limit|limit reached|rate.?limit|out of (usage|credits)|credit balance|quota|exceeded your|plan\b/i
export function explainReason(reason: string): string {
  return SIGNED_OUT_RE.test(reason) ? `Claude Code on this computer looks signed out or out of plan (sign in or check the plan; this is not a bad release): ${reason}` : reason
}

const SANDBOX_RE = /setgroups|userns|user namespace|apply-seccomp|unshare|bwrap/i
function sandboxReason(error: string): string {
  const e = oneLine(error)
  return SANDBOX_RE.test(e)
    ? oneLine(`the job sandbox cannot run commands: Linux user namespaces are restricted (AppArmor: apparmor_restrict_unprivileged_userns=1): ${e}`)
    : oneLine(`the job sandbox cannot run commands: ${e}`)
}

const oneLine = (s: string): string => {
  const line = s.replace(/\r/g, '').split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line
}

export async function readSelfCheck(home: string): Promise<SelfCheckRecord | null> {
  try {
    const r = JSON.parse(await readFile(selfCheckPath(home), 'utf8')) as Partial<SelfCheckRecord>
    if (typeof r.version !== 'string' || typeof r.at !== 'number' || !['running', 'passed', 'failed'].includes(r.status as string)) return null
    return { version: r.version, status: r.status as SelfCheckStatus, at: r.at, ...(typeof r.reason === 'string' ? { reason: r.reason } : {}) }
  } catch { return null }
}

async function writeSelfCheck(home: string, r: SelfCheckRecord): Promise<void> {
  await mkdir(dirname(selfCheckPath(home)), { recursive: true, mode: 0o700 })
  await writeFileAtomic(selfCheckPath(home), `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 })
}

export interface EnsureSelfCheckOpts {
  home: string
  /** The release this worker runs now. */
  version: string
  run: SelfCheckRun
  /** Stop taking jobs (the worker's pause file). */
  pause: () => Promise<void>
  now?: () => number
  log?: (line: string) => void
}

/**
 * Has this release been checked on this machine? If not, check it now. Returns whether the worker may
 * claim jobs. A failed check pauses the worker and is remembered for the release, so a restart does not
 * quietly take jobs again; `worker start` forgets it (clearSelfCheck) and the check runs again.
 */
export async function ensureSelfCheck(o: EnsureSelfCheckOpts): Promise<{ ok: true } | { ok: false; reason: string }> {
  const now = o.now ?? Date.now
  const log = o.log ?? (() => {})
  const known = await readSelfCheck(o.home)
  if (known?.version === o.version && known.status === 'passed') return { ok: true }
  if (known?.version === o.version && known.status === 'failed') {
    await o.pause()
    return { ok: false, reason: known.reason ?? 'the check failed' }
  }
  await writeSelfCheck(o.home, { version: o.version, status: 'running', at: now() })
  log(`self-check on v${o.version}: running a tiny job before taking work`)
  let verdict: { ok: true } | { ok: false; reason: string }
  try {
    const nonce = newSelfCheckNonce()
    const want = `PONG ${expectedSelfCheckHash(nonce)}`
    const r = await o.run({ prompt: selfCheckPrompt(nonce), timeoutSec: SELF_CHECK_TIMEOUT_SEC })
    const failed = r.ok ? /SANDBOX-FAILED\b[:\s]*([\s\S]*)/.exec(r.result) : null
    verdict = r.ok && r.result.split('\n').some(l => l.trim() === want) ? { ok: true }
      : failed ? { ok: false, reason: sandboxReason(failed[1] ?? '') }
      : { ok: false, reason: explainReason(oneLine(r.reason ?? '') || (r.ok ? `the job did not prove it ran a command (expected "PONG <hash>"): ${oneLine(r.result)}` : oneLine(r.result)) || 'the job did not finish') }
  } catch (e) {
    verdict = { ok: false, reason: oneLine(e instanceof Error ? e.message : String(e)) || 'the job could not start' }
  }
  if (verdict.ok) {
    await writeSelfCheck(o.home, { version: o.version, status: 'passed', at: now() })
    log(`self-check passed on v${o.version}`)
    return verdict
  }
  await writeSelfCheck(o.home, { version: o.version, status: 'failed', reason: verdict.reason, at: now() })
  await o.pause()
  log(`self-check failed on v${o.version}: ${verdict.reason}; paused (seeyourai worker start to try again)`)
  return verdict
}

/** The owner resumed the worker: forget a failed check so the next start runs it again. */
export async function clearSelfCheck(home: string): Promise<void> {
  const r = await readSelfCheck(home)
  if (r && r.status !== 'passed') await rm(selfCheckPath(home), { force: true })
}

/** What the owner reads. */
export function selfCheckWords(r: { status: SelfCheckStatus; version: string; reason?: string } | null | undefined): string | null {
  if (!r) return null
  switch (r.status) {
    case 'running': return `checking v${r.version} before taking jobs…`
    case 'passed': return `self-check passed on v${r.version}`
    case 'failed': return `self-check failed on v${r.version}: ${r.reason ?? 'the check failed'}. Paused, no previous build to go back to. Fix it, then run: seeyourai worker start`
  }
}

/**
 * Tell the owner once when a worker reports a failed check (the primary calls it on each info report).
 * `send` is the existing owner-alert path; it returns false when there is no channel, and then the
 * alert is tried again at the next report. Once per worker and release.
 */
export async function alertSelfCheckOnce(
  home: string, worker: string, check: { status: SelfCheckStatus; version: string; reason?: string } | undefined,
  send: (message: string) => Promise<boolean>,
): Promise<boolean> {
  if (check?.status !== 'failed') return false
  const file = join(commandsDir(home), 'self-check-alerted.json')
  let told: Record<string, string> = {}
  try { told = JSON.parse(await readFile(file, 'utf8')) as Record<string, string> } catch { /* none yet */ }
  if (told[worker] === check.version) return false
  if (!await send(`⚠️ Worker ${worker}: ${selfCheckWords(check)}`)) return false
  told[worker] = check.version
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeFileAtomic(file, `${JSON.stringify(told, null, 2)}\n`, { mode: 0o600 })
  return true
}
