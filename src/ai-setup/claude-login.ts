// Sign in to Claude from the dashboard: run `claude auth login` in a pty of our own,
// show its address, pass on the code that was pasted, and report what
// `claude auth status` says. The output of the command is only ever matched against
// what is known here. It echoes the code, so it is never returned, logged or kept.

import { homedir } from 'node:os'
import { botPath } from '../agents/index.ts'
import { onEnd } from '../lib/core/on-end.ts'
import { execCapture, type ExecResult } from '../lib/core/proc.ts'
import { serverEnv, serverPath } from '../lib/system/tmux.ts'
import type { LoginState, LoginView } from './types.ts'
import { overSsh } from '../commands/ask-daemon.ts'
import { checkCode, planName, SIGN_IN_LIMIT_MS, signInUrl } from './validate.ts'

export { checkCode, planName, signInUrl }

export interface LoginPty {
  write(text: string): void
  /** Ask it to end; `hard` = make it. */
  kill(hard: boolean): void
  exited: Promise<number>
}

interface LoginTimers {
  setTimeout(fn: () => void, ms: number, unref?: boolean): unknown
  clearTimeout(timer: unknown): void
}

const realTimers: LoginTimers = {
  setTimeout(fn, ms, unref) {
    const timer = setTimeout(fn, ms)
    if (unref) timer.unref?.()
    return timer
  },
  clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

export interface LoginDeps {
  which?: (bin: string, path: string) => string | null
  /** The PATH bots get. */
  path?: () => Promise<string>
  /** What bots are started in. */
  botsEnv?: () => Promise<Record<string, string | undefined>>
  exec?: (cmd: string[], env: Record<string, string | undefined>) => Promise<ExecResult>
  spawn?: (cmd: string[], o: { env: Record<string, string>; cwd: string; onData: (text: string) => void }) => LoginPty
  env?: Record<string, string | undefined>
  home?: string
  /** An added account's configuration folder (claude-accounts.ts): the sign-in and the question are about that folder alone. Absent = this machine's own sign-in. */
  configDir?: string
  platform?: NodeJS.Platform
  /** The page it is shown on is another computer's (account-sign-in.ts): its words say "that computer". */
  elsewhere?: boolean
  /** Asked for by the owner's own signed-in session: it ends another sign-in that is going on here. Without it, this one is refused. */
  takesOver?: boolean
  /** The whole sign-in. */
  limitMs?: number
  /** Until its address is there. */
  urlMs?: number
  /** Between the code and its answer. */
  checkMs?: number
  /** Between asking it to end and making it. */
  killMs?: number
  now?: () => number
  timers?: LoginTimers
}

export type { LoginState, LoginView } from './types.ts'

export interface AuthStatus {
  /** null = it did not say. */
  loggedIn: boolean | null
  installed: boolean
  account?: string
  /** The organisation the account signed in under, when Claude says. Only with the account. */
  org?: string
  /** The plan's name, when Claude says. */
  plan?: string
}

const KEEP = 64 * 1024
const ESC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;:?<=>]*[ -/]*[@-~]|\x1b[()#][0-9A-Za-z]|\x1b[=>78DEHMNOZc]/g

/** The first whole https address in raw output: Claude's, or null; `other` = there was one, but not Claude's. */
export function findUrl(raw: string): { url: string | null; other: boolean } {
  let other = false
  // Whole = something that cannot be part of it follows.
  for (const m of raw.matchAll(/https?:\/\/[^\s\x00-\x1f\x7f"'<>\\^`{|}]+(?=[\s\x00-\x1f\x7f])/g)) {
    const url = signInUrl(m[0])
    if (url) return { url, other: false }
    other = true
  }
  return { url: null, other }
}

// What it says about a code it does not even try.
const REFUSED: [RegExp, string][] = [
  [/only works in a browser on this machine/i, 'That is the address of a page, not the code. Copy the code the page shows.'],
  [/That's a web address|is a web address/i, 'That is a web address, not the code. Copy the code the page shows.'],
  [/looks like a verification code/i, 'That looks like a code from an email or an app. Copy the long code Claude\'s page shows after you sign in.'],
  [/doesn't look like the full code|full code was copied/i, 'That is not the whole code. Copy all of it, with the # in the middle.'],
]

// Why it gave up.
const FAILED: [RegExp, string][] = [
  [/keychain/i, 'The sign-in could not be saved: the macOS keychain refused. If this machine is at its login screen, or the dashboard was started over SSH, sign in at the machine and try again.'],
  [/could not be saved|couldn't save|EACCES|EROFS|ENOSPC/i, 'The sign-in could not be saved on this machine.'],
  [/managed settings/i, 'This machine\'s managed settings want another kind of sign-in. Run "claude" in a terminal and use /login.'],
  [/certificate|SSL/i, 'A certificate on the way to Claude was not accepted: a proxy or antivirus program may be in between.'],
  [/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|timed out|timeout/i, 'Claude could not be reached from this machine.'],
  [/organization|not allowed|forbidden|status code 403/i, 'Claude did not allow this account to sign in here.'],
  [/invalid|expired|status code 40[01]|Bad Request|Unauthorized/i, 'Claude did not accept the code. A code works once, and only for the link it came from.'],
]

/** A Mac whose keychain is shut, told to an owner who is not at it. */
const KEYCHAIN_THERE = 'That Mac could not save the sign-in: its keychain is closed. macOS opens it when somebody logs in at its screen, and keeps it closed to a dashboard that was started over SSH. Log in at that Mac\'s screen, then start again here.'

/** The sign-in going on in this process, whoever started it: one at a time on a computer. */
let going: ClaudeLogin | null = null

const first = (list: [RegExp, string][], text: string) => list.find(([re]) => re.test(text))?.[1]

function realPty(cmd: string[], o: { env: Record<string, string>; cwd: string; onData: (text: string) => void }): LoginPty {
  const decoder = new TextDecoder()
  const p = Bun.spawn(cmd, {
    cwd: o.cwd, env: o.env,
    // Wide, so that nothing is ever broken over two lines.
    terminal: { cols: 4000, rows: 50, name: 'xterm-256color', data: (_t, d) => o.onData(decoder.decode(d, { stream: true })) },
  })
  return {
    write: text => { p.terminal?.write(text) },
    kill: hard => { p.kill(hard ? 'SIGKILL' : 'SIGTERM') },
    exited: p.exited.finally(() => { try { p.terminal?.close() } catch { /* closed */ } }),
  }
}

/** An environment without what would make Claude Code sign in some other way. */
export function signInEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$)/.test(k)) continue
    out[k] = v
  }
  return out
}

/** The command's environment in the pty. */
export function loginEnv(env: Record<string, string | undefined>, path: string): Record<string, string> {
  return {
    ...signInEnv(env), PATH: path, TERM: 'xterm-256color',
    // The link is for whoever is looking at the page, so no browser opens here.
    BROWSER: 'true',
    CLAUDE_CODE_FULL_SIGN_IN_LINK: '1',
  }
}

export class ClaudeLogin {
  private shown: LoginView = { state: 'idle' }
  private waiters = new Set<() => void>()
  private pty: LoginPty | null = null
  private raw = ''
  private run = 0
  private timers = new Set<unknown>()
  private checkTimer: unknown
  private onExit: (() => void) | null = null
  private readonly clock: LoginTimers

  constructor(private readonly d: LoginDeps = {}) {
    this.clock = d.timers ?? realTimers
  }

  private get view(): LoginView { return this.shown }
  private set view(v: LoginView) {
    this.shown = v
    for (const told of [...this.waiters]) told()
  }

  /** Until it stands otherwise than now, or `ms` are over. */
  changed(ms: number): Promise<void> {
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); this.waiters.delete(done); resolve() }
      const timer = setTimeout(done, ms)
      this.waiters.add(done)
    })
  }

  /** What is signed in, in words. */
  private get who(): string { return this.d.configDir || this.d.elsewhere ? 'this account' : 'this machine' }
  private get Who(): string { return this.d.configDir || this.d.elsewhere ? 'This account' : 'This machine' }

  state(): LoginView {
    return { ...this.view }
  }

  get busy(): boolean {
    return ['starting', 'waiting', 'checking'].includes(this.view.state)
  }

  /** Over SSH macOS keeps the login keychain shut to us. */
  keychainNote(): string | null {
    if ((this.d.platform ?? process.platform) !== 'darwin' || !overSsh(this.d.env ?? process.env)) return null
    return 'This dashboard was started over SSH, where macOS keeps the login keychain shut, so a sign-in from here may not be saved. Start the dashboard at the machine, or sign in there.'
  }

  private async claude(): Promise<{ at: string | null; path: string }> {
    const path = await (this.d.path ?? (async () => botPath((await serverPath().catch(() => null)) ?? process.env.PATH)))()
    return { at: (this.d.which ?? ((b, p) => Bun.which(b, { PATH: p })))('claude', path), path }
  }

  /** As a bot would find it: a key in this process's environment is not one they have. */
  async status(includeAccount = false): Promise<AuthStatus> {
    const { at, path } = await this.claude()
    if (!at) return { installed: false, loggedIn: null }
    const env = await (this.d.botsEnv ?? (async () => this.d.env ?? (await serverEnv().catch(() => null)) ?? process.env))()
    const r = await (this.d.exec ?? ((cmd, e) => execCapture(cmd, { timeoutMs: 10_000, env: e })))([at, 'auth', 'status'], this.d.configDir ? { ...signInEnv(env), PATH: path, CLAUDE_CONFIG_DIR: this.d.configDir } : { ...env, PATH: path })
    try {
      const { loggedIn, email, orgName, subscriptionType } = JSON.parse(r.stdout) as { loggedIn?: unknown; email?: unknown; orgName?: unknown; subscriptionType?: unknown }
      const account = includeAccount && loggedIn === true && typeof email === 'string' &&
        email.length <= 256 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined
      const org = account && typeof orgName === 'string' && orgName.trim() && orgName.length <= 128 ? orgName.trim() : undefined
      const plan = loggedIn === true ? planName(subscriptionType) : null
      return { installed: true, loggedIn: typeof loggedIn === 'boolean' ? loggedIn : null, ...(account ? { account } : {}), ...(org ? { org } : {}), ...(plan ? { plan } : {}) }
    } catch {
      return { installed: true, loggedIn: null }
    }
  }

  /** Starts one, unless this machine is signed in. `refused` = why none was started. */
  async start(): Promise<{ refused?: string }> {
    if (this.busy) return { refused: 'A sign-in is already going on.' }
    // A test that forgot its stand-in would open Claude's real sign-in on the computer it runs on.
    if (process.env.SEEYOURAI_TEST_SANDBOX && !this.d.which && !this.d.spawn) return { refused: 'No real sign-in from a test.' }
    if (going && going !== this && going.busy) {
      if (!this.d.takesOver) return { refused: 'Another Claude sign-in is going on on this computer. Finish or cancel it first; it ends by itself within 10 minutes.' }
      going.cancel()
    }
    going = this
    const run = ++this.run
    const limit = this.d.limitMs ?? SIGN_IN_LIMIT_MS
    const now = this.d.now ?? Date.now
    this.raw = ''
    this.view = { state: 'starting', endsAt: now() + limit }
    let at: string | null, path: string
    try {
      const found = await this.claude()
      at = found.at
      path = found.path
      if (!at) this.end(run, 'failed', 'Claude Code is not installed on this machine, or not where agents look for it.')
      else if ((await this.status()).loggedIn === true) this.end(run, 'done', `${this.Who} is already signed in to Claude.`)
    } catch {
      this.end(run, 'failed', 'Claude Code could not be asked whether it is signed in.')
      return {}
    }
    if (run !== this.run || !this.busy || !at) return {}

    let pty: LoginPty
    try {
      pty = (this.d.spawn ?? realPty)([at, 'auth', 'login'], {
        env: { ...loginEnv(this.d.env ?? process.env, path), ...(this.d.configDir ? { CLAUDE_CONFIG_DIR: this.d.configDir } : {}) }, cwd: this.d.home ?? homedir(),
        onData: text => { if (run === this.run) this.data(text) },
      })
    } catch {
      this.end(run, 'failed', 'Claude Code could not be started.')
      return {}
    }
    this.pty = pty
    this.onExit = onEnd(() => pty.kill(true))
    this.after(limit, () => this.end(run, 'timeout', `The sign-in was not finished in time (${Math.max(1, Math.round(limit / 60_000))} min), so it was ended. Start again for a new link.`))
    this.after(this.d.urlMs ?? 45_000, () => {
      if (run !== this.run || this.view.state !== 'starting') return
      const { other } = findUrl(this.raw)
      this.end(run, 'failed', other ? 'Claude Code showed an address that is not Claude\'s own sign-in page, so it was not used.' : 'Claude Code started, but showed no sign-in address.')
    })
    pty.exited.then(code => this.exited(run, code), () => this.exited(run, 1))
    return {}
  }

  /** Types the pasted code into it. */
  code(v: unknown): { error?: string; status?: number } {
    if (this.view.state !== 'waiting' || !this.pty) return { error: this.view.state === 'checking' ? 'A code is being checked.' : 'No sign-in is waiting for a code. Start again.', status: 409 }
    const c = checkCode(v)
    if ('error' in c) return { error: c.error, status: 400 }
    const run = this.run
    this.raw = ''
    this.view = { state: 'checking', url: this.view.url, endsAt: this.view.endsAt }
    this.checkTimer = this.after(this.d.checkMs ?? 60_000, () => {
      if (run === this.run && this.view.state === 'checking') this.end(run, 'failed', 'Claude Code took the code and then said nothing for a minute.')
    })
    this.pty.write(`${c.code}\r`)
    return {}
  }

  /** Signed in some other way while this one waits: there is nothing left to do here. Not while a code is checked: that may be what did it. */
  signedIn(): void {
    if (['starting', 'waiting'].includes(this.view.state)) this.end(this.run, 'done', `${this.Who} was signed in to Claude some other way, so this sign-in was ended.`)
  }

  cancel(): void {
    if (this.busy) this.end(this.run, 'cancelled', 'The sign-in was cancelled.')
  }

  /** Back to where a new one can be started. */
  clear(): void {
    if (!this.busy) this.view = { state: 'idle' }
  }

  private data(text: string): void {
    if (!this.busy) return
    this.raw = (this.raw + text).slice(-KEEP)
    if (this.view.state === 'starting') {
      const { url } = findUrl(this.raw)
      if (url) {
        this.raw = ''
        this.view = { state: 'waiting', url, endsAt: this.view.endsAt }
      }
    } else if (this.view.state === 'checking') {
      const problem = first(REFUSED, this.raw.replace(ESC, ''))
      if (problem) {
        this.raw = ''
        this.clock.clearTimeout(this.checkTimer)
        this.view = { state: 'waiting', url: this.view.url, problem, endsAt: this.view.endsAt }
      }
    }
  }

  private async exited(run: number, code: number): Promise<void> {
    if (run !== this.run || !this.busy) return
    const coded = this.view.state === 'checking'
    // Its echo of the code (it has a # in it) is not something it said.
    const said = this.raw.replace(ESC, '').split(/[\r\n]+/).filter(l => !l.includes('#')).join('\n')
    this.raw = ''
    const status = await this.status().catch(() => ({ installed: true, loggedIn: null }))
    if (run !== this.run || !this.busy) return
    if (code === 0) {
      if (status.loggedIn === true) return this.end(run, 'done', `Signed in. Claude Code says ${this.who} is logged in.`)
      const mac = (this.d.platform ?? process.platform) === 'darwin'
      if (mac && this.d.elsewhere && status.loggedIn === false) return this.end(run, 'failed', KEYCHAIN_THERE)
      return this.end(run, 'failed', `Claude Code finished the sign-in, but ${status.loggedIn === false ? 'says it is not logged in' : 'does not say whether it is logged in'}.${mac ? ` ${this.keychainNote() ?? 'The macOS keychain may have refused to store it; sign in at the machine, in a terminal.'}` : ''}`)
    }
    // Logged in all the same = by something else.
    const also = status.loggedIn === true ? ` Claude Code says ${this.who} is logged in, though not by this sign-in.` : ''
    this.end(run, 'failed', `${this.d.elsewhere && /keychain/i.test(said) ? KEYCHAIN_THERE : first(FAILED, said) ?? (coded ? 'Claude Code could not sign in with that code.' : 'Claude Code stopped before the sign-in was finished.')}${also}`)
  }

  private after(ms: number, fn: () => void): unknown {
    const t = this.clock.setTimeout(() => { this.timers.delete(t); fn() }, ms, true)
    this.timers.add(t)
    return t
  }

  /** The one way out: nothing it said is kept, and the process is gone. */
  private end(run: number, state: LoginState, detail: string): void {
    if (run !== this.run || !this.busy) return
    for (const t of this.timers) this.clock.clearTimeout(t)
    this.timers.clear()
    this.raw = ''
    if (going === this) going = null
    this.view = { state, detail: this.d.elsewhere ? detail.replaceAll('this machine', 'that computer').replaceAll('This machine', 'That computer') : detail }
    const pty = this.pty
    const onExit = this.onExit
    this.pty = null
    this.onExit = null
    if (!pty) return
    try { pty.kill(false) } catch { /* gone */ }
    const hard = this.clock.setTimeout(() => { try { pty.kill(true) } catch { /* gone */ } }, this.d.killMs ?? 2000)
    void pty.exited.catch(() => {}).then(() => {
      this.clock.clearTimeout(hard)
      onExit?.()
    })
  }
}
