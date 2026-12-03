// One question to Claude with nothing attached: no tools, MCP servers, AGENTS.md/CLAUDE.md, settings,
// hooks, skills or saved session, because the text is not trusted.
//
// Checked, not assumed: the CLI's init record must report zero tools and zero MCP servers, or
// the answer is thrown away.

import { rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'

export interface OneshotRequest {
  system: string
  /** Sent over stdin. */
  user: string
  model: string
}

export type OneshotResult =
  | { ok: true; text: string; costUsd: number | null; ms: number }
  | { ok: false; error: string; ms: number }

export type Oneshot = (req: OneshotRequest) => Promise<OneshotResult>

const ONESHOT_TIMEOUT_MS = 90_000
/** A backstop on one call, far above what a summary costs. */
const MAX_BUDGET_USD = '0.25'
const MAX_STDOUT_BYTES = 1024 * 1024

export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/

/** The exact command line. The system prompt goes by file so it never shows in `ps`. */
export function oneshotArgs(claudeBin: string, model: string, systemFile: string): string[] {
  return [
    claudeBin, '-p',
    '--model', model,
    '--effort', 'low',
    '--output-format', 'stream-json', '--verbose', // carries the init record we check
    '--restricted', // no command tools; user/project/local settings ignored
    '--safe-mode', // no AGENTS.md/CLAUDE.md, skills, plugins, hooks, MCP, custom agents
    '--tools', '',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-chrome',
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--max-budget-usd', MAX_BUDGET_USD,
    '--system-prompt-file', systemFile,
  ]
}

// An ALLOWLIST. A bot's environment carries its channel tokens (and starting a
// channel with one seizes the live poller), its identity and its mail folder;
// none of that may reach this process, including variables invented later.
const PASS_ENV = [
  'HOME', 'PATH', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
  // How Claude Code signs in. On macOS the login itself is in the keychain.
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
] as const

export function oneshotEnv(ambient: Record<string, string | undefined>, overrides: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of PASS_ENV) if (ambient[k]) env[k] = ambient[k]!
  if (!env.USER) {
    try { env.USER = userInfo().username } catch { /* keychain lookup may then fail; reported as such */ }
  }
  return {
    ...env,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ...overrides,
  }
}

/** Nobody is signed in: an operator has to act, and then it works at once. */
export const isAuthError = (error: string): boolean =>
  /not logged in|login expired|please run \/login|authentication_(failed|error)|invalid api key|oauth token (has )?(expired|been revoked)/i.test(error)

/** Parse the CLI's stream-json output. Pure, so every refusal is testable. */
export function parseOneshotOutput(stdout: string): { ok: true; text: string; costUsd: number | null } | { ok: false; error: string } {
  let init: Record<string, unknown> | null = null
  let result: Record<string, unknown> | null = null
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    let o: Record<string, unknown>
    try { o = JSON.parse(line) as Record<string, unknown> } catch { continue }
    if (!o || typeof o !== 'object') continue
    if (o.type === 'system' && o.subtype === 'init') init = o
    if (o.type === 'result') result = o
  }
  if (result?.is_error === true) {
    // Claude Code's own error text ("Not logged in…", a limit message), never the model's.
    return { ok: false, error: `claude reported ${String(result.subtype)}: ${String(result.result ?? '').replace(/\s+/g, ' ').slice(0, 160)}` }
  }
  if (!init) return { ok: false, error: 'no init record in the output — cannot prove the call had no tools' }
  const empty = (v: unknown) => Array.isArray(v) && v.length === 0
  if (!empty(init.tools) || !empty(init.mcp_servers)) return { ok: false, error: 'the call was NOT tool-free (init lists tools or MCP servers) — answer discarded' }
  if (!result) return { ok: false, error: 'no result record in the output' }
  if (result.subtype !== 'success' || typeof result.result !== 'string') {
    return { ok: false, error: `claude reported ${String(result.subtype)}: ${String(result.result ?? '').replace(/\s+/g, ' ').slice(0, 160)}` }
  }
  return { ok: true, text: result.result, costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null }
}

async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const chunks: Uint8Array[] = []
  let n = 0
  for await (const c of stream as unknown as AsyncIterable<Uint8Array>) {
    if (n < max) chunks.push(c)
    n += c.length
  }
  return Buffer.concat(chunks).subarray(0, max).toString('utf8')
}

export interface OneshotDeps {
  claudeBin?: string
  /** Ambient environment to pick from; defaults to this process's. */
  env?: Record<string, string | undefined>
  path?: string
  /** A 0600 file holding a long-lived `claude setup-token` token. Used when it exists. */
  tokenFile?: string
  timeoutMs?: number
}

/** Calls in flight, so that a process told to stop does not leave one running. */
const inFlight = new Set<{ kill: () => void; dir: string }>()

function killOneshots(): void {
  for (const c of inFlight) {
    c.kill()
    rmSync(c.dir, { recursive: true, force: true })
  }
  inFlight.clear()
}

/** For a process that makes calls: take them down with it. (Nothing can be done about SIGKILL.) */
export function killOneshotsOnExit(): void {
  process.on('exit', killOneshots)
  for (const [sig, n] of [['SIGTERM', 15], ['SIGINT', 2], ['SIGHUP', 1]] as const) {
    process.on(sig, () => process.exit(128 + n))
  }
}

/** The real thing: spawn `claude` in a fresh, empty directory. */
export function claudeOneshot(deps: OneshotDeps = {}): Oneshot {
  return async req => {
    const started = Date.now()
    const fail = (error: string): OneshotResult => ({ ok: false, error, ms: Date.now() - started })
    if (!MODEL_RE.test(req.model)) return fail(`bad model name`)
    const dir = await mkdtemp(join(tmpdir(), 'sya-oneshot-'))
    let timer: ReturnType<typeof setTimeout> | undefined
    let call: { kill: () => void; dir: string } | undefined
    try {
      const cwd = join(dir, 'empty')
      await mkdir(cwd)
      const systemFile = join(dir, 'system.txt')
      await writeFile(systemFile, req.system, { mode: 0o600 })
      const overrides: Record<string, string> = {}
      if (deps.path) overrides.PATH = deps.path
      const token = deps.tokenFile ? (await readFile(deps.tokenFile, 'utf8').catch(() => '')).trim() : ''
      if (token) overrides.CLAUDE_CODE_OAUTH_TOKEN = token
      const env = oneshotEnv(deps.env ?? process.env, overrides)
      const bin = Bun.which(deps.claudeBin ?? 'claude', { PATH: env.PATH ?? '' })
      if (!bin) return fail('claude not found on PATH')
      const proc = Bun.spawn(oneshotArgs(bin, req.model, systemFile), {
        cwd, env, stdin: new Blob([req.user]), stdout: 'pipe', stderr: 'pipe',
      })
      inFlight.add(call = { kill: () => proc.kill('SIGKILL'), dir })
      let timedOut = false
      timer = setTimeout(() => { timedOut = true; proc.kill('SIGKILL') }, deps.timeoutMs ?? ONESHOT_TIMEOUT_MS)
      // Wait on EXIT, not on the pipes: a grandchild could hold them open past a kill.
      const out = readCapped(proc.stdout, MAX_STDOUT_BYTES)
      const errOut = readCapped(proc.stderr, 4096)
      const code = await proc.exited
      if (timedOut) return fail(`timed out after ${Math.round((deps.timeoutMs ?? ONESHOT_TIMEOUT_MS) / 1000)}s`)
      const parsed = parseOneshotOutput(await out)
      if (!parsed.ok) return fail(code === 0 ? parsed.error : `exit ${code}: ${parsed.error} ${(await errOut).replace(/\s+/g, ' ').slice(0, 160)}`.trim())
      if (code !== 0) return fail(`exit ${code}`)
      return { ok: true, text: parsed.text, costUsd: parsed.costUsd, ms: Date.now() - started }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    } finally {
      clearTimeout(timer)
      if (call) inFlight.delete(call)
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
