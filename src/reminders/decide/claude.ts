// The `claude` way to decide (decide.ts): `claude -p` with the Claude Code login the agent already
// has, so no API key. It counts against the agent's plan; there is no bill per call.
//
// Like the framework's other helper call (lib/claude/claude-oneshot.ts, whose environment allowlist
// this reuses), it runs with nothing attached: no tools, no MCP servers, no settings (so no hooks,
// plugins or CLAUDE.md), no slash commands, no saved session, in an empty folder of our own outside
// the agent's folder. The message goes on stdin only. The system part goes by file (owner-only, in the
// caller's folder, rewritten only when it changes, so its cache holds). On top of the allowlist, every
// ANTHROPIC_* value is dropped: an API key in the environment must not be used by accident, and the
// login is the agent's own (its CLAUDE_CONFIG_DIR, or its keychain entry).
//
// One call at a time per caller; a time limit that ends the process and its children (own process group).

import { spawn } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isAuthError, MODEL_RE, oneshotEnv } from '../../lib/claude/claude-oneshot.ts'
import { answerSchema, count, picksFrom, type DecideResult, type DecideWay } from './decide.ts'

export const CLAUDE_LIMIT_MS = 12_000
export const CLAUDE_DEFAULT_MODEL = 'haiku'
const MAX_STDOUT_BYTES = 256 * 1024

/** The exact command line. Nothing of the message is on it. */
export function claudeArgs(bin: string, model: string, systemFile: string, schema: string): string[] {
  return [
    bin, '-p',
    '--model', model,
    '--effort', 'low',
    '--system-prompt-file', systemFile,
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--output-format', 'json',
    '--json-schema', schema,
  ]
}

/** The claude-oneshot allowlist, without any ANTHROPIC_* value. */
export function claudeEnv(ambient: Record<string, string | undefined>): Record<string, string> {
  const env = oneshotEnv(ambient)
  for (const k of Object.keys(env)) if (k.startsWith('ANTHROPIC_')) delete env[k]
  return env
}

/** What `claude -p --output-format json` printed: the picks from `structured_output`, the usage, the estimate. */
export function readClaudeAnswer(stdout: string, offered: ReadonlySet<number>, label: string, max: number):
  { picks: number[]; tokens: { input: number; output: number; cacheWrite: number; cacheRead: number }; estimate?: number } | { why: string; auth?: true } {
  let o: Record<string, unknown>
  try { o = JSON.parse(stdout.trim()) as Record<string, unknown> } catch { return { why: 'got an answer it could not read' } }
  if (!o || typeof o !== 'object') return { why: 'got an answer it could not read' }
  if (o.is_error === true || (typeof o.subtype === 'string' && o.subtype !== 'success')) {
    // Claude Code's own text says whether nobody is signed in; nothing of it is repeated.
    if (isAuthError(String(o.result ?? ''))) return { why: 'cannot be made: Claude Code is not signed in for this agent', auth: true }
    return { why: `was refused by Claude Code (${String(o.subtype ?? 'error').replace(/[^\w-]/g, '').slice(0, 40)})` }
  }
  const out = o.structured_output as Record<string, unknown> | undefined
  const picks = picksFrom(out && typeof out === 'object' ? out[label] : undefined, offered, max)
  if (!picks) return { why: 'got an answer it could not read' }
  const u = (o.usage && typeof o.usage === 'object' ? o.usage : {}) as Record<string, unknown>
  return {
    picks,
    tokens: { input: count(u.input_tokens), output: count(u.output_tokens), cacheWrite: count(u.cache_creation_input_tokens), cacheRead: count(u.cache_read_input_tokens) },
    ...(typeof o.total_cost_usd === 'number' && Number.isFinite(o.total_cost_usd) ? { estimate: o.total_cost_usd } : {}),
  }
}

/** Writes the system part to `path` (owner-only) only when it changed, so the same bytes stay. */
export function writeSystemFile(path: string, text: string): void {
  let old: string | null = null
  try { old = readFileSync(path, 'utf8') } catch { /* first time */ }
  if (old !== text) {
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, text, { mode: 0o600 })
    renameSync(tmp, path)
  }
  chmodSync(path, 0o600)
}

/** An empty folder of our own, outside the agent's folder, the same one each time for one caller. */
export function emptyFolder(base: string, key: string): string {
  const uid = process.getuid?.() ?? 0
  const top = join(base, `sya-decide-${uid}`)
  const dir = join(top, createHash('sha256').update(key).digest('hex').slice(0, 16))
  for (const d of [top, dir]) {
    mkdirSync(d, { recursive: true, mode: 0o700 })
    const st = lstatSync(d)
    if (!st.isDirectory() || st.isSymbolicLink() || (process.getuid && st.uid !== uid)) throw new Error('the empty folder is not ours')
    chmodSync(d, 0o700)
  }
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true })
  return dir
}

/** Calls in flight, so that a process told to stop does not leave one running. */
const inFlight = new Set<number>()
let exitHooked = false
const killGroup = (pid: number): void => { try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } } }

export interface ClaudeWayOptions {
  model: string
  /** Absolute path of the system part's file, in the caller's own owner-only folder. */
  systemFile: string
  /** The caller, for the empty folder (an agent's folder). */
  key: string
  /** The environment to pick from (the agent's). Defaults to this process's. */
  env?: Record<string, string | undefined>
  /** Where the empty folder goes. Defaults to the temporary folder. */
  tmp?: string
}

export function claudeWay(o: ClaudeWayOptions): DecideWay {
  const env = claudeEnv(o.env ?? process.env)
  let bin: string | null = null
  const find = (): string | null => Bun.which('claude', { PATH: env.PATH ?? '' })
  return {
    via: 'claude',
    billed: false,
    oneAtATime: true,
    async ready() {
      if (!MODEL_RE.test(o.model)) return 'NOTE_PICKER_MODEL is not a model name'
      if (!isAbsolute(o.systemFile)) return 'the system file is not an absolute path'
      bin = find()
      return bin ? null : 'claude is not on the agent\'s PATH'
    },
    run(c): Promise<DecideResult> {
      const t0 = Date.now()
      const fail = (kind: 'timeout' | 'refused' | 'unreadable' | 'failed', why: string): DecideResult => ({ ok: false, kind, why, usd: 0, ms: Date.now() - t0, via: 'claude' })
      bin ??= find()
      if (!bin) return Promise.resolve(fail('failed', 'could not find claude'))
      let cwd: string
      try {
        writeSystemFile(o.systemFile, c.system)
        cwd = emptyFolder(o.tmp ?? tmpdir(), o.key)
      } catch { return Promise.resolve(fail('failed', 'could not prepare its files')) }
      const limit = c.limitMs ?? CLAUDE_LIMIT_MS
      return new Promise(resolve => {
        // Its own process group, so the limit ends whatever it started too.
        const child = spawn(bin!, claudeArgs(bin!, o.model, o.systemFile, JSON.stringify(answerSchema(c.label, c.max))).slice(1), {
          cwd, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
        })
        const pid = child.pid
        if (pid) {
          inFlight.add(pid)
          if (!exitHooked) { exitHooked = true; process.on('exit', () => { for (const p of inFlight) killGroup(p) }) }
        }
        let out = ''
        let n = 0
        child.stdout!.on('data', (b: Buffer) => { if (n < MAX_STDOUT_BYTES) out += b.toString('utf8'); n += b.length })
        child.stdin!.on('error', () => { /* it went away; the exit says how */ })
        child.stdin!.end(c.user)
        let timedOut = false
        // Ended at the limit; and if even its exit does not come, the slot is freed all the same.
        const timer = setTimeout(() => { timedOut = true; if (pid) killGroup(pid); setTimeout(() => settle(null), 2000).unref?.() }, limit)
        let done = false
        const finish = (r: DecideResult) => {
          if (done) return
          done = true
          clearTimeout(timer)
          if (pid) { killGroup(pid); inFlight.delete(pid) } // whatever it left behind goes too
          child.stdout!.destroy()
          resolve(r)
        }
        child.on('error', () => finish(fail('failed', 'could not start claude')))
        let ended = false
        let exitCode: number | null | undefined
        child.stdout!.on('end', () => { ended = true; if (exitCode !== undefined) settle(exitCode) })
        // On EXIT, not on the pipes: a child it started could hold them open. Its output gets a moment to arrive.
        child.on('exit', code => {
          exitCode = code
          if (timedOut || ended) settle(code)
          else setTimeout(() => settle(code), 300)
        })
        const settle = (code: number | null) => {
          if (timedOut) return finish(fail('timeout', `failed (timed out after ${Math.round(limit / 100) / 10}s)`))
          const ans = readClaudeAnswer(out, c.offered, c.label, c.max)
          if ('why' in ans) return finish(fail(ans.auth ? 'refused' : code === 0 ? 'unreadable' : 'failed', code === 0 || ans.auth ? ans.why : `failed (exit ${code})`))
          if (code !== 0) return finish(fail('failed', `failed (exit ${code})`))
          finish({ ok: true, picks: ans.picks, tokens: ans.tokens, usd: 0, ...(ans.estimate !== undefined ? { usdEstimate: ans.estimate } : {}), ms: Date.now() - t0, via: 'claude' })
        }
      })
    },
  }
}
