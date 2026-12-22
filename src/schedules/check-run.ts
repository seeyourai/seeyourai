// Run a schedule's `when:` check, then wake the agent only when it exits 0.
//
// The tick does not wait for it (launchWhenCheck): a slow check must not hold up
// the other agents. The worker is a detached process, and it holds the schedule's
// lock until it has recorded what happened, so a second tick does not start another.
// On a timeout the command's whole process group is killed.

import { devCliRun } from '../lib/core/dev-run.ts'
import { chmodSync, closeSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { type BotContext, resolveBotContext } from '../agents/index.ts'
import { BOT_NAME_RE } from '../agents/view.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import {
  addChunk, buildCheckedPrompt, checkEnv, checkInFlight, checkLockPath, emptyCount, INLINE_MAX_BYTES, INLINE_MAX_LINES, jobPath, lineCount, newCheckId,
  outcomeOfExit, payloadPath, PAYLOAD_CAP_BYTES, purgePayloads, readChecks, readJob, reapDeadChecks, recordWaitingCheck, runsDir, trimNote, upsertCheck,
  writeJob, type WhenJob,
} from './check.ts'
import { isCheckApproved } from './check-approval.ts'
import { markCronRun, markWindowStart } from './edit.ts'
import { parseUntilFrontmatter, scheduleBody } from './file.ts'
import { tickStamp } from '../lib/core/dates.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { type Logger, makeLogger } from '../lib/core/log.ts'
import { guardedCheckArgv } from '../workers/index.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { runSchedule } from './run.ts'

export interface CommandSpec {
  command: string
  cwd: string
  env: Record<string, string>
  signal: AbortSignal
  onChunk: (chunk: Uint8Array) => void
}

export interface CommandEnd {
  code: number | null
  /** Set when it could not start, crashed, or was killed. A plain non-zero exit leaves this unset. */
  error?: string
}

/** What runs the shell command. Tests pass a fake; the tick's worker uses `shellRunner`. */
export interface CommandRunner {
  start(spec: CommandSpec): Promise<CommandEnd>
}

export interface CheckClock {
  now(): number
  /** Call `fn` when the clock reaches `at` (ms). Returns a cancel. */
  at(at: number, fn: () => void): () => void
}

export const realClock: CheckClock = {
  now: () => Date.now(),
  at(at, fn) {
    const handle = setTimeout(fn, Math.max(0, at - Date.now()))
    return () => clearTimeout(handle)
  },
}

const says = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function readLimited(stream: ReadableStream<Uint8Array> | null | undefined, max: number): Promise<string> {
  if (!stream) return ''
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let n = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && n < max) {
        const take = value.subarray(0, max - n)
        chunks.push(take)
        n += take.length
      }
    }
  } catch { /* the process was killed */ }
  return Buffer.concat(chunks).toString('utf8')
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ }
  }
}

/** `/bin/sh -c`, its own process group, stdout streamed out through `onChunk` and never buffered whole. */
export const shellRunner: CommandRunner = {
  async start(spec) {
    if (spec.signal.aborted) return { code: null, error: 'timed out' }
    let proc: ReturnType<typeof Bun.spawn>
    try {
      proc = Bun.spawn(guardedCheckArgv(spec.command, homedir()), {
        cwd: spec.cwd,
        env: spec.env,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      })
    } catch (e) {
      return { code: null, error: `cannot start: ${says(e)}` }
    }
    const onAbort = () => killGroup(proc.pid)
    if (spec.signal.aborted) onAbort()
    else spec.signal.addEventListener('abort', onAbort, { once: true })
    const stdout = proc.stdout
    const stderr = proc.stderr
    if (!stdout || typeof stdout === 'number' || typeof stderr === 'number') {
      onAbort()
      return { code: null, error: 'cannot start: no output stream' }
    }
    const pump = (async () => {
      const reader = stdout.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (value?.byteLength) spec.onChunk(value)
        }
      } catch { /* killed while reading */ }
    })()
    const errTextP = readLimited(stderr, 4096)
    const code = await proc.exited
    await pump
    const errText = (await errTextP).trim()
    spec.signal.removeEventListener('abort', onAbort)
    if (spec.signal.aborted) return { code: null, error: 'timed out' }
    if (proc.signalCode) return { code: null, error: `the check crashed (${proc.signalCode})` }
    // The macOS sandbox refused to start the check: say so, or the schedule just stops firing.
    if (/sandbox_apply|sandbox-exec:/.test(errText)) return { code, error: `the macOS sandbox for this check could not start (${errText.split('\n')[0]})` }
    if ((code === 126 || code === 127) && errText) return { code, error: `cannot start: ${errText.split('\n')[0]}` }
    return { code }
  },
}

export interface PerformOpts {
  home: string
  agent: string
  cwd: string
  schedule: string
  command: string
  runId: string
  due: number
  timeoutMs: number
  /** The schedule's instruction body, pasted after the header when the check finds work. */
  body: string
  stamp: string
  runner: CommandRunner
  clock: CheckClock
  parentEnv: NodeJS.ProcessEnv
  /** Tests pass a small one. The real cap is 64 MB. */
  capBytes?: number
  /** When the record was opened. Defaults to the clock now. */
  startedAt?: number
}

export interface PerformResult {
  state: 'fired' | 'nothing' | 'error'
  error?: string
  prompt?: string
  bytes: number
  lines: number
  /** One line for the bot's log. */
  line: string
}

/** Run the check, stream its stdout to the payload file, and record what happened. Does not wake the agent. */
export async function performCheck(o: PerformOpts): Promise<PerformResult> {
  const cap = o.capBytes ?? PAYLOAD_CAP_BYTES
  const startedAt = o.startedAt ?? o.clock.now()
  const dir = runsDir(o.home, o.agent)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  purgePayloads(dir, o.clock.now(), { home: o.home, agent: o.agent })
  const path = payloadPath(o.home, o.agent, o.runId)
  const fd = openSync(path, 'w', 0o600)
  chmodSync(path, 0o600)
  const count = emptyCount()
  const ac = new AbortController()
  let timedOut = false
  const cancel = o.clock.at(startedAt + o.timeoutMs <= o.clock.now() ? o.clock.now() : startedAt + o.timeoutMs, () => {
    timedOut = true
    ac.abort()
  })
  // The timer is armed from `startedAt`, which is when the tick launched it.
  if (o.clock.now() >= startedAt + o.timeoutMs) {
    timedOut = true
    ac.abort()
  }
  let end: CommandEnd
  try {
    end = await o.runner.start({
      command: o.command,
      cwd: o.cwd,
      env: checkEnv(o.parentEnv, o.agent, o.runId),
      signal: ac.signal,
      onChunk: chunk => {
        const kept = addChunk(count, chunk, cap)
        if (kept.length) writeSync(fd, kept)
      },
    })
  } catch (e) {
    end = { code: null, error: `cannot start: ${says(e)}` }
  } finally {
    cancel()
    try {
      if (count.truncated) writeSync(fd, trimNote(cap))
    } catch { /* the record below still says what happened */ }
    closeSync(fd)
  }
  const lines = lineCount(count)
  const decided = timedOut
    ? { state: 'error' as const, error: `timed out after ${Math.round(o.timeoutMs / 1000)}s` }
    : outcomeOfExit(end.code, end.error)
  let prompt: string | undefined
  if (decided.state !== 'fired') {
    try { unlinkSync(path) } catch { /* nothing was kept */ }
  } else {
    let inline: string | undefined
    if (count.inline && count.bytes <= INLINE_MAX_BYTES && lines <= INLINE_MAX_LINES) inline = Buffer.concat(count.inline).toString('utf8')
    prompt = buildCheckedPrompt(o.schedule, o.body, o.stamp, { path, bytes: count.bytes, lines, inline, truncated: count.truncated || undefined, id: o.runId })
  }
  const finishedAt = o.clock.now()
  upsertCheck(o.home, o.agent, {
    id: o.runId,
    schedule: o.schedule,
    due: o.due,
    startedAt,
    state: decided.state,
    finishedAt,
    ...(decided.error ? { error: decided.error } : {}),
    ...(decided.state === 'fired' ? { bytes: count.bytes, lines, ...(count.truncated ? { truncated: true } : {}) } : {}),
  }, finishedAt)
  const line = decided.state === 'fired'
    ? `schedule ${o.schedule}: check found work (${count.bytes} bytes) → ${path}`
    : decided.state === 'nothing'
      ? `schedule ${o.schedule}: checked, nothing new`
      : `schedule ${o.schedule}: check error: ${decided.error}`
  return { state: decided.state, ...(decided.error ? { error: decided.error } : {}), ...(prompt ? { prompt } : {}), bytes: count.bytes, lines, line }
}

export interface PreparedPrompt {
  id: string
  prompt: string
}

/** Start the check without waiting for it. 'busy' = one is already running for this schedule. */
export function launchWhenCheck(
  ctx: BotContext,
  spec: { schedule: string; command: string; timeoutSec: number; due: number; countTarget?: number },
  log: Logger,
  opts: { now?: () => number; startCheck?: (job: WhenJob) => void | Promise<unknown> } = {},
): 'started' | 'busy' {
  const now = (opts.now ?? Date.now)()
  reapDeadChecks(ctx.seeyouraiHome, ctx.botName, now)
  if (checkInFlight(ctx.seeyouraiHome, ctx.botName, spec.schedule, now)) return 'busy'
  const runId = newCheckId(now)
  const job: WhenJob = {
    schedule: spec.schedule,
    command: spec.command,
    timeoutSec: spec.timeoutSec,
    due: spec.due,
    runId,
    ...(spec.countTarget !== undefined ? { countTarget: spec.countTarget } : {}),
  }
  upsertCheck(ctx.seeyouraiHome, ctx.botName, { id: runId, schedule: spec.schedule, due: spec.due, startedAt: now, state: 'running' }, now)
  writeJob(ctx.seeyouraiHome, ctx.botName, job)
  const start = opts.startCheck ?? (() => spawnWhenWorker(ctx.harnessDir, ctx.botName, runId))
  try {
    const pending = start(job)
    if (pending && typeof (pending as Promise<unknown>).then === 'function') {
      void (pending as Promise<unknown>).catch(e => void log(`schedule ${spec.schedule} check failed: ${says(e)}`))
    }
  } catch (e) {
    // No worker will ever read its request file.
    try { unlinkSync(jobPath(ctx.seeyouraiHome, ctx.botName, runId)) } catch { /* already gone */ }
    upsertCheck(ctx.seeyouraiHome, ctx.botName, {
      id: runId, schedule: spec.schedule, due: spec.due, startedAt: now, state: 'error', finishedAt: now, error: `cannot start: ${says(e)}`,
    }, now)
    void log(`schedule ${spec.schedule} check error: cannot start: ${says(e)}`)
  }
  return 'started'
}

/** The detached worker the tick starts. It outlives the tick, and records the result when the check ends. */
export function spawnWhenWorker(harnessDir: string, bot: string, runId: string): void {
  const args = ['internal', 'schedule-check', bot, runId]
  const argv = isCompiledPath(import.meta.url) ? [process.execPath, ...args] : [...devCliRun(process.execPath, harnessDir), ...args]
  Bun.spawn(argv, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true }).unref()
}

/** What `seeyourai internal schedule-check` runs. */
export async function runWhenWorker(home: string, harnessDir: string, bot: string, runId: string): Promise<void> {
  if (!BOT_NAME_RE.test(bot)) throw new Error('not an agent name')
  const job = readJob(home, bot, runId)
  if (!job) return
  const ctx = await resolveBotContext({ selfHarnessDir: harnessDir, botEnvPath: botEnvPath(botsDirOf(home), bot), botNameOverride: bot })
  const log = makeLogger(ctx.logFile, false)
  const release = tryMachineLock(checkLockPath(home, bot, job.schedule))
  if (!release) return // the tick will see it still running, or reap it if this process already died
  try {
    if (!isCheckApproved(home, bot, job.schedule, job.command, job.timeoutSec)) {
      recordWaitingCheck(home, bot, job.schedule, job.due, Date.now())
      await log(`schedule ${job.schedule}: check waiting for your OK`)
      return
    }
    const file = join(ctx.schedulesDir, `${job.schedule}.md`)
    const text = await Bun.file(file).text().catch(() => '')
    const result = await performCheck({
      home,
      agent: bot,
      cwd: ctx.botDir,
      schedule: job.schedule,
      command: job.command,
      runId,
      due: job.due,
      timeoutMs: job.timeoutSec * 1000,
      body: scheduleBody(text),
      stamp: tickStamp(new Date(job.due)),
      runner: shellRunner,
      clock: realClock,
      parentEnv: process.env,
      startedAt: readStarted(home, bot, runId) ?? Date.now(),
    })
    await log(result.line)
    if (result.state === 'fired' && result.prompt) {
      // `count:` counts wakes, not checks that found nothing. Stamped before handover, as the tick does.
      if (job.countTarget !== undefined) await markCronRun(ctx.botDir, job.schedule, job.countTarget)
      // The check found work, so the start happened: only now can its window be closed.
      if (parseUntilFrontmatter(text)) await markWindowStart(ctx.botDir, job.schedule, new Date(job.due).toISOString())
      await runSchedule(ctx, job.schedule, log, undefined, { id: runId, prompt: result.prompt })
    }
  } catch (e) {
    const msg = says(e)
    const now = Date.now()
    upsertCheck(home, bot, { id: runId, schedule: job.schedule, due: job.due, startedAt: now, state: 'error', finishedAt: now, error: msg }, now)
    await log(`schedule ${job.schedule} check error: ${msg}`)
  } finally {
    release()
    try { unlinkSync(jobPath(home, bot, runId)) } catch { /* already gone */ }
  }
}

function readStarted(home: string, bot: string, id: string): number | undefined {
  return readChecks(home, bot).find(r => r.id === id)?.startedAt
}
