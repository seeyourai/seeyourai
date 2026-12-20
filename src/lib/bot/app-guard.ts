// The app guard: an agent must never write into an INSTALLED application without the owner's yes.
// `seeyourai internal app-guard` is a PreToolUse hook that reads the tool call (JSON on stdin)
// and blocks writes under /Applications, /System/Applications and ~/Applications. A .app bundle
// anywhere else (a project's build output) is not protected. Reading, listing, and running a
// program inside a bundle are allowed. Pure decision code: no network.
//
// Known gaps (a heuristic over shell text, not a sandbox): `ls /Applications | xargs rm`, paths
// built from variables ($VAR, command substitution), and writes by interpreters (osascript,
// python -c, node -e). The rule file telling the agent to ask the owner is the main defence.
//
// The disk can stall: a lookup on a drive that does not answer (a slow or sleeping external disk,
// or macOS holding the open for a permission question nobody sees) never returns, and a blocked
// synchronous call cannot be interrupted. So the hook never looks anything up on its own thread:
// `decideToolCallTimed` resolves the paths a decision needs with async lookups (they run on other
// threads), waits at most RESOLVE_BUDGET_MS, and then decides with what it has. A path the decision
// needed but could not resolve takes the stricter reading: its written form is still checked, and
// if that does not already block, the call is refused with "could not check <path>". Never allowed.

import { realpathSync } from 'node:fs'
import { realpath as realpathAsync } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

export interface GuardEnv {
  home: string
  /** Protected application folders (resolved). */
  roots: string[]
  /** The real path; throws when there is none, and throws `Unresolved` when the disk did not answer in time. */
  realpath: (p: string) => string
  /** Told about each path a decision needed but could not resolve (set by decideToolCall). */
  unresolved?: (p: string) => void
}

/** A path the disk did not answer for in time. The guard never reads this as "not there". */
export class Unresolved extends Error {
  constructor(readonly path: string) { super(`the disk did not answer for ${path}`) }
}

export function defaultGuardEnv(): GuardEnv {
  const home = homedir()
  return { home, roots: ['/Applications', '/System/Applications', join(home, 'Applications')], realpath: p => realpathSync(p) }
}

/** What the hook uses: the same folders, async lookups (off this thread) and a time limit. */
export interface GuardDeps {
  home: string
  roots: string[]
  /** An async realpath; it may never settle. */
  resolve: (p: string) => Promise<string>
  budgetMs: number
}

/** How long the hook waits for the disk before it decides with what it has. The hook's own limit
 * in the agent's settings (APP_GUARD_HOOK_TIMEOUT_S, commands/bot-folder.ts) sits above it. */
export const RESOLVE_BUDGET_MS = 2500

export function defaultGuardDeps(): GuardDeps {
  const { home, roots } = defaultGuardEnv()
  return { home, roots, resolve: p => realpathAsync(p), budgetMs: RESOLVE_BUDGET_MS }
}

/** The sentence an agent sees when a path could not be checked in time. */
export const unresolvedReason = (p: string): string =>
  `could not check ${p}: the disk did not answer; try again, or tell the owner macOS may be showing a permission question`

/** Run a check that may need a path the disk did not answer for: report the path and read this check as
 * "no"; decideToolCall then refuses the call unless another check already blocked it. */
function known(env: GuardEnv, check: () => boolean): boolean {
  try {
    return check()
  } catch (err) {
    if (!(err instanceof Unresolved) || !env.unresolved) throw err
    env.unresolved(err.path)
    return false
  }
}

/** The real form of a path, or null when it does not exist (or cannot be read). `Unresolved` passes through. */
function realOrNull(p: string, env: GuardEnv): string | null {
  try { return env.realpath(p) } catch (err) { if (err instanceof Unresolved) throw err; return null }
}

const under = (p: string, roots: Iterable<string>): boolean => { for (const r of roots) if (p === r || p.startsWith(r + sep)) return true; return false }

export interface GuardResult {
  block: boolean
  reason?: string
  /** A read-guard block: the message says what to do instead, not "ask the owner". */
  read?: boolean
  /** Refused only because the disk did not answer for this path in time. */
  unchecked?: string
}

/** Other apps' data folders, relative to the home. The one place the names live; everything else imports them. */
export const CONTAINER_DIRS = ['Library/Containers', 'Library/Group Containers'] as const
/** Deny rules for the Read tool (Claude Code permission syntax: `~/` is the home). */
export const CONTAINER_READ_DENY = CONTAINER_DIRS.map(d => `Read(~/${d}/**)`)
const SIZE_HINT = 'Never walk the home folder or ~/Library, and never read another app\'s container. Size named folders instead, for example `du -sh ~/Library/Developer/CoreSimulator ~/Library/Caches/<name>`.'

const WALKERS = new Set(['du', 'find', 'ls', 'rg', 'grep', 'egrep', 'fgrep', 'tree', 'fd', 'fdfind', 'ag', 'ack', 'ncdu', 'dust', 'gdu', 'dua'])
/** Wrappers that run the next command; `-u root` style flags of these take a value. */
const WRAPPERS = new Set(['sudo', 'doas', 'time', 'nice', 'nohup', 'env', 'xargs', 'command', 'exec', 'timeout', 'ionice', 'caffeinate', 'builtin', 'stdbuf'])
const VALUE_FLAGS = new Set(['-u', '-g', '-n', '-p', '-C', '-h', '-I', '-L', '-P', '-s', '-k'])

/** Index of the command a simple command runs: past env assignments, wrappers and their flags. -1 when none. */
function commandIndex(words: string[]): number {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) continue
    if (isFlag(w)) { if (VALUE_FLAGS.has(w) && i > 0 && WRAPPERS.has(commandName(words[i - 1]!) ?? '')) i++; continue }
    const name = commandName(w)
    if (name !== null && WRAPPERS.has(name)) { if (name === 'timeout' && /^\d/.test(words[i + 1] ?? '')) i++; continue }
    return i
  }
  return -1
}
/** Walkers whose first plain argument is the pattern, not a path. */
const PATTERN_FIRST = new Set(['rg', 'grep', 'egrep', 'fgrep', 'fd', 'fdfind', 'ag', 'ack'])
const GLOB_CHARS = /[*?[\]{]/

/** A `find` that looks one level only (`-maxdepth 0` or `1`, no `-exec`/`-delete`): it lists a folder's own entries and never
 * descends, so it raises no macOS privacy prompt. Anything else (no -maxdepth, 2 or more, a value we cannot read) is a walk. */
function shallowFind(rest: string[]): boolean {
  let depth = Infinity
  let seen = false
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i]!
    if (/^-(exec|execdir|ok|okdir|delete|fprint\w*|fls)$/.test(w)) return false
    if (w === '-maxdepth') {
      const v = rest[i + 1] ?? ''
      if (!/^\d+$/.test(v)) return false
      depth = seen ? Math.max(depth, Number(v)) : Number(v)
      seen = true
    }
  }
  return depth <= 1
}

/** Does a glob component match a name? Bun's glob, so `Con*` and `C?ntainers` are caught. */
function globMatches(pattern: string, name: string): boolean {
  try { return new Bun.Glob(pattern).match(name) } catch { return true }
}

/** The folders a walk must never be rooted at, from one home: the home, every folder above it, ~/Library. */
function broadRootsOf(h: string, out = new Set<string>()): Set<string> {
  out.add(join(h, 'Library'))
  for (let d = h; ; d = dirname(d)) { out.add(d); if (d === dirname(d)) break }
  return out
}

/** The broad roots from the written home and the real one. Throws `Unresolved` when the home did not answer. */
function broadRoots(env: GuardEnv): Set<string> {
  const out = broadRootsOf(env.home)
  const real = realOrNull(env.home, env)
  return real && real !== env.home ? broadRootsOf(real, out) : out
}

const containerRootsOf = (h: string): string[] => CONTAINER_DIRS.map(d => join(h, d))

function containerRoots(env: GuardEnv): string[] {
  const real = realOrNull(env.home, env)
  return [...new Set([env.home, ...(real ? [real] : [])])].flatMap(containerRootsOf)
}

/** A path (no glob) that is, or resolves under, another app's container. Lexical first, so a container is never
 * touched and a written container path is refused without any lookup. */
function isContainerPath(path: string, env: GuardEnv): boolean {
  if (under(path, containerRootsOf(env.home))) return true
  const roots = containerRoots(env)
  return under(path, roots) || under(resolveReal(path, env), roots)
}

/** Split a glob path at its first wildcard: the folder before it, the component with it. */
function splitGlob(abs: string): { dir: string; comp: string } | null {
  const parts = abs.split('/')
  const i = parts.findIndex(c => GLOB_CHARS.test(c))
  if (i < 0) return null
  return { dir: parts.slice(0, i).join('/') || '/', comp: parts[i]! }
}

/** Why this path (a shell word or a tool's path) breaks the read guard, or null. `walk`: a recursive walk starts here. */
function readProblem(word: string, cwd: string, env: GuardEnv, walk: boolean): string | null {
  const w = word.startsWith('--') && word.includes('=') ? word.slice(word.indexOf('=') + 1) : word
  if (!w || isFlag(w)) return null
  const abs = expand(w, cwd, env)
  const g = splitGlob(abs)
  if (g) {
    const lib = join(env.home, 'Library')
    if (g.dir === lib && CONTAINER_DIRS.some(d => globMatches(g.comp, d.slice('Library/'.length)))) return `\`${word}\` would reach another app's container`
    if (walk && (broadRootsOf(env.home).has(g.dir) || known(env, () => broadRoots(env).has(g.dir)))) return `\`${word}\` starts a walk over the home folder or ~/Library`
    return known(env, () => isContainerPath(g.dir, env)) ? `\`${word}\` is in another app's container` : null
  }
  if (known(env, () => isContainerPath(abs, env))) return `\`${word}\` is another app's container`
  if (walk && (broadRootsOf(env.home).has(abs) || known(env, () => { const b = broadRoots(env); return b.has(abs) || b.has(resolveReal(abs, env)) }))) return `\`${word}\` is a walk over the home folder or ~/Library`
  return null
}

/** The read guard for one simple command: containers, mdfind, and recursive walks from a broad root. */
function readGuard(words: string[], cwd: string, env: GuardEnv): string | null {
  const ci = commandIndex(words)
  const cmd = ci < 0 ? null : commandName(words[ci]!)
  if (cmd === 'mdfind') return '`mdfind` searches every app\'s data, containers included'
  const walker = cmd !== null && WALKERS.has(cmd) ? cmd : null
  const at = ci
  let roots: string[] = []
  if (walker) {
    const rest = words.slice(at + 1)
    const plain = rest.filter(x => !isFlag(x) && !/^&?>>?\|?$/.test(x))
    const flags = rest.filter(isFlag)
    const recursive = walker === 'find' ? !shallowFind(rest) : walker !== 'ls' && walker !== 'grep' && walker !== 'egrep' && walker !== 'fgrep'
      || (walker === 'ls' && flags.some(f => /^-[a-zA-Z]*R/.test(f) || f === '--recursive'))
      || (walker.endsWith('grep') && flags.some(f => /^-[a-zA-Z]*[rR]/.test(f) || f === '--recursive' || f === '--dereference-recursive'))
    if (recursive) {
      if (walker === 'find') {
        const i = rest.findIndex(x => isFlag(x) || x === '!' || x === '(')
        roots = rest.slice(0, i < 0 ? rest.length : i).filter(x => !isFlag(x))
      } else {
        // `rg --files ~` and `rg -e x ~` have no pattern word, so every plain word is a folder.
        const noPattern = flags.some(f => f === '--files' || f === '-e' || f.startsWith('--regexp'))
        roots = PATTERN_FIRST.has(walker) && !noPattern ? plain.slice(1) : plain
      }
      if (!roots.length) roots = [cwd]
    }
  }
  for (const w of words.slice(1)) {
    if (/^&?>>?\|?$/.test(w)) continue
    const p = readProblem(w, cwd, env, roots.includes(w))
    if (p) return p
  }
  for (const r of roots) if (r === cwd) { const p = readProblem(cwd, cwd, env, true); if (p) return `a walk with no folder named starts in the current folder: ${p}` }
  return null
}

const ALLOW: GuardResult = { block: false }

/** A name no file system accepts (a part over 255 bytes, a NUL, or longer than any PATH_MAX): no command can
 * open it, so it is never looked up and its written form is its real form. */
const unopenable = (p: string): boolean => p.includes('\0') || p.length > 4096 || p.split('/').some(c => Buffer.byteLength(c) > 255)

/** Realpath of the nearest existing ancestor, with the rest appended. Throws `Unresolved` when the disk did not
 * answer for one of them: that is never read as "not there". */
function resolveReal(p: string, env: GuardEnv): string {
  let cur = p
  const rest: string[] = []
  for (let i = 0; i < 64; i++) {
    try {
      if (unopenable(cur)) throw new Error('ENAMETOOLONG')
      return join(env.realpath(cur), ...rest.reverse())
    } catch (err) {
      if (err instanceof Unresolved) throw err
      const parent = dirname(cur)
      if (parent === cur) break
      rest.push(cur.slice(parent.length).replace(/^\/+/, ''))
      cur = parent
    }
  }
  return p
}

/** Is this path, written or real, inside an application folder? The written form is checked first and needs no lookup. */
function isProtected(path: string, env: GuardEnv): boolean {
  if (under(path, env.roots)) return true
  return known(env, () => {
    const roots = new Set(env.roots)
    for (const r of env.roots) { const real = realOrNull(r, env); if (real) roots.add(real) }
    return under(path, roots) || under(resolveReal(path, env), roots)
  })
}

function expand(token: string, cwd: string, env: GuardEnv): string {
  let t = token.replace(/^\$HOME(?=\/|$)|^\$\{HOME\}(?=\/|$)/, env.home)
  if (t === '~' || t.startsWith('~/')) t = env.home + t.slice(1)
  return resolve(isAbsolute(t) ? t : join(cwd, t))
}

/** Split a shell command into segments of words; quotes honoured, no substitution. */
export function shellSegments(cmd: string): string[][] {
  const segs: string[][] = []
  let words: string[] = []
  let cur = ''
  let has = false
  let quote = ''
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false }
  const endSeg = () => { endWord(); if (words.length) segs.push(words); words = [] }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!
    if (quote) {
      if (c === quote) quote = ''
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length) cur += cmd[++i]
      else cur += c
      continue
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue }
    if (c === '\\' && i + 1 < cmd.length) { cur += cmd[++i]; has = true; continue }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      // `&>` and `>&` are redirections, not separators.
      if (c === '&' && (cmd[i + 1] === '>' || cmd[i - 1] === '>')) { cur += c; has = true; continue }
      endSeg()
      while (cmd[i + 1] === c && c !== ';' && c !== '\n') i++
      continue
    }
    if (c === '$' && cmd[i + 1] === '{') {
      // `${HOME}` is one word, not a group.
      const end = cmd.indexOf('}', i)
      if (end > 0) { cur += cmd.slice(i, end + 1); has = true; i = end; continue }
    }
    if (c === '(' || c === ')' || c === '{' || c === '}') { endSeg(); continue }
    if (c === ' ' || c === '\t') { endWord(); continue }
    if (c === '>') {
      // A redirection operator stands as its own word, so its target is the next one.
      endWord()
      let op = '>'
      while (cmd[i + 1] === '>' || cmd[i + 1] === '|') op += cmd[++i]
      words.push(op)
      continue
    }
    cur += c
    has = true
  }
  endSeg()
  return segs
}

const ANY_ARG = new Set(['rm', 'rmdir', 'mv', 'xattr', 'chmod', 'chown', 'chgrp', 'chflags', 'touch', 'codesign', 'tee', 'truncate', 'unlink', 'shred', 'trash', 'mkdir', 'setfile'])
// These only write to their LAST argument; reading from a bundle is fine.
const LAST_ARG = new Set(['cp', 'ln', 'ditto', 'rsync', 'install'])
const WRITE_VERBS = new Set([...ANY_ARG, ...LAST_ARG])
const BIN_DIRS = ['/bin/', '/usr/bin/', '/sbin/', '/usr/sbin/', '/usr/local/bin/', '/opt/homebrew/bin/']
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])
const MAX_DEPTH = 4

const isFlag = (w: string) => w.startsWith('-') && w.length > 1

/** The command a word names: a bare name, or a program in a standard bin folder; never a path into an app. */
function commandName(w: string): string | null {
  if (!w.includes('/')) return w
  const dir = BIN_DIRS.find(d => w.startsWith(d) && !w.slice(d.length).includes('/'))
  return dir ? w.slice(dir.length) : null
}

/** Every write verb anywhere in a simple command, so `sudo -u root rm`, `nice -n 5 rm`, `env -i X=1 rm`
 * and `find -exec rm` all show up without knowing each wrapper's options. */
function verbsOf(words: string[]): string[] {
  const verbs: string[] = []
  for (const w of words) {
    const name = commandName(w)
    if (name && WRITE_VERBS.has(name)) verbs.push(name)
    if (w === '-delete') verbs.push('rm')
  }
  return verbs
}

/** The script of `sh -c '...'` (also `-lc`), if this command runs one. */
function shellScript(words: string[]): string | null {
  for (let i = 0; i < words.length; i++) {
    const name = commandName(words[i]!)
    if (!name || !SHELLS.has(name)) continue
    for (let j = i + 1; j < words.length - 1; j++) {
      if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[j]!)) return words[j + 1]!
    }
  }
  return null
}

export function decideBash(command: string, startCwd: string, env: GuardEnv, depth = 0): GuardResult {
  let cwd = startCwd || env.home
  const hit = (p: string, why: string): GuardResult => ({ block: true, reason: `${why}: ${p}` })
  for (const words of shellSegments(command)) {
    // Redirections write to their target.
    for (let i = 0; i < words.length - 1; i++) {
      if (/^&?>>?\|?$/.test(words[i]!) || words[i] === '>|') {
        const t = words[i + 1]!
        if (!t.startsWith('&') && isProtected(expand(t, cwd, env), env)) return hit(t, 'redirects output into an application')
      }
    }
    const script = depth < MAX_DEPTH ? shellScript(words) : null
    if (script !== null) {
      const inner = decideBash(script, cwd, env, depth + 1)
      if (inner.block) return inner
    }
    const readWhy = readGuard(words, cwd, env)
    if (readWhy) return { block: true, read: true, reason: readWhy }
    const first = words[0] ?? ''
    // A bare `cd` (or `cd --`) goes to the home folder.
    if (first === 'cd' && (words[1] === undefined || words[1] === '--' && words[2] === undefined)) { cwd = env.home; continue }
    if (first === 'cd' && words[1]) { cwd = expand(words[1] === '--' ? words[2]! : words[1], cwd, env); continue }
    if (first === 'pushd' && words[1]) { cwd = expand(words[1], cwd, env); continue }
    const verbs = verbsOf(words).filter(v => WRITE_VERBS.has(v))
    if (!verbs.length) continue
    const args = words.filter(w => !isFlag(w) && !/^&?>>?$/.test(w))
    const onlyLast = verbs.every(v => LAST_ARG.has(v))
    const targets = onlyLast ? args.slice(-1) : args
    for (const a of targets) {
      if (a.startsWith('{') || a === ';' || a === '+') continue
      if (isProtected(expand(a, cwd, env), env)) return hit(a, `\`${verbs[0]}\` would change an application`)
    }
    // `find /Applications ... -exec rm`: the path is the find root, not an rm argument.
    if (words.some(w => commandName(w) === 'find')) {
      for (const a of words.slice(1)) {
        if (isFlag(a) || a.startsWith('(')) break
        if (isProtected(expand(a, cwd, env), env)) return hit(a, '`find` would change an application')
      }
    }
  }
  return ALLOW
}

/** Each distinct path is looked up once per decision (errors too); the home and the app folders once. */
function memoized(realpath: (p: string) => string): (p: string) => string {
  const seen = new Map<string, { ok: string } | { err: unknown }>()
  return p => {
    let e = seen.get(p)
    if (!e) {
      try { e = { ok: realpath(p) } } catch (err) { e = { err } }
      seen.set(p, e)
    }
    if ('err' in e) throw e.err
    return e.ok
  }
}

/** The decision, plus the paths it needed but the disk did not answer for. Those refuse the call unless
 * another check already did; they are never read as allowed. */
export function decideWithUnresolved(input: unknown, env: GuardEnv): { result: GuardResult; unresolved: string[] } {
  const unresolved: string[] = []
  const e: GuardEnv = { ...env, realpath: memoized(env.realpath), unresolved: p => { if (!unresolved.includes(p)) unresolved.push(p) } }
  const r = decide(input, e)
  if (r.block || !unresolved.length) return { result: r, unresolved }
  return { result: { block: true, unchecked: unresolved[0]!, reason: `Blocked by seeyourai: ${unresolvedReason(unresolved[0]!)}.` }, unresolved }
}

export function decideToolCall(input: unknown, env: GuardEnv = defaultGuardEnv()): GuardResult {
  return decideWithUnresolved(input, env).result
}

/** The hook's decision with a time limit. It runs the (synchronous) decision against a cache of answers; each
 * pass names the paths still missing, which are looked up together, off this thread, and the pass runs again.
 * When the budget is spent, the last pass treats whatever is still missing as `Unresolved` (the stricter
 * reading). A lookup that never settles is simply left behind: the hook process exits with its answer. */
export async function decideToolCallTimed(input: unknown, deps: GuardDeps): Promise<{ result: GuardResult; unresolved: string[]; lookups: number }> {
  type Entry = { ok: string } | { err: unknown } | { pending: Promise<void> }
  const cache = new Map<string, Entry>()
  const base = { home: deps.home, roots: deps.roots }
  let late = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>(res => { timer = setTimeout(() => { late = true; res() }, deps.budgetMs) })
  try {
    for (let pass = 0; pass < 64 && !late; pass++) {
      // A missing answer is read as "not there" in a gathering pass, so the parents it would need are gathered too.
      const missing = new Set<string>()
      const gather = (p: string): string => {
        const e = cache.get(p)
        if (e && 'ok' in e) return e.ok
        if (e && 'err' in e) throw e.err
        missing.add(p)
        throw new Error('ENOENT')
      }
      try { decideWithUnresolved(input, { ...base, realpath: gather }) } catch { /* bad input: the final pass throws it */ }
      if (!missing.size) break
      const waits: Promise<void>[] = []
      for (const p of missing) {
        let e = cache.get(p)
        if (!e) {
          const pending = Promise.resolve().then(() => deps.resolve(p)).then(ok => { cache.set(p, { ok }) }, err => { cache.set(p, { err }) })
          e = { pending }
          cache.set(p, e)
        }
        if ('pending' in e) waits.push(e.pending)
      }
      await Promise.race([Promise.all(waits), deadline])
    }
  } finally {
    clearTimeout(timer)
  }
  const final = (p: string): string => {
    const e = cache.get(p)
    if (e && 'ok' in e) return e.ok
    if (e && 'err' in e) throw e.err
    throw new Unresolved(p)
  }
  return { ...decideWithUnresolved(input, { ...base, realpath: final }), lookups: cache.size }
}

function decide(input: unknown, env: GuardEnv): GuardResult {
  if (!input || typeof input !== 'object') throw new Error('not an object')
  const i = input as { tool_name?: unknown; tool_input?: Record<string, unknown>; cwd?: unknown }
  const tool = typeof i.tool_name === 'string' ? i.tool_name : ''
  const ti = i.tool_input && typeof i.tool_input === 'object' ? i.tool_input : {}
  const cwd = typeof i.cwd === 'string' ? i.cwd : env.home
  const ask = 'Ask the owner in chat and wait for a yes before changing anything inside an application.'
  let r: GuardResult = ALLOW
  if (tool === 'Bash') {
    if (typeof ti.command === 'string') r = decideBash(ti.command, cwd, env)
  } else if (tool === 'Read') {
    const p = [ti.file_path, ti.path].find((x): x is string => typeof x === 'string' && !!x)
    const why = p ? readProblem(p, cwd, env, false) : null
    if (why) r = { block: true, read: true, reason: `Read: ${why}` }
  } else if (tool === 'Glob' || tool === 'Grep') {
    const root = typeof ti.path === 'string' && ti.path ? ti.path : cwd
    let why = readProblem(root, cwd, env, true)
    // An absolute pattern (`~/Library/**`) names its own root.
    for (const k of ['pattern', 'glob']) {
      const pat = ti[k]
      if (!why && typeof pat === 'string' && (pat.startsWith('/') || pat.startsWith('~') || pat.startsWith('$HOME'))) why = readProblem(pat, cwd, env, true)
    }
    if (why) r = { block: true, read: true, reason: `${tool}: ${why}` }
  } else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = [ti.file_path, ti.notebook_path, ti.path].find((x): x is string => typeof x === 'string' && !!x)
    if (p && isProtected(expand(p, cwd, env), env)) r = { block: true, reason: `${tool} would change an application: ${p}` }
  }
  if (r.block && r.read) return { block: true, read: true, reason: `Blocked by seeyourai: ${r.reason}. ${SIZE_HINT}` }
  return r.block ? { block: true, reason: `Blocked by seeyourai: ${r.reason}. ${ask}` } : ALLOW
}

/** How long the hook waits, in all, for its log lines and notices after it has decided. */
export const AFTER_MS = 2000

/** A waiter for side jobs that share one time limit; a side job's failure never changes the answer. */
function boundedBy(until: number): (work: () => Promise<unknown>) => Promise<void> {
  return async work => {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.resolve().then(work).catch(() => {}), new Promise<void>(res => { timer = setTimeout(res, Math.max(0, until - Date.now())) })])
    clearTimeout(timer)
  }
}

/** The hook entry point: the tool call JSON on stdin. 2 = blocked (stderr tells the agent); a tool call that is not
 * readable JSON fails open. A path the disk did not answer for never does: see decideToolCallTimed. `env` is a
 * synchronous environment (tests) or, by default, the timed one. `onSlowDisk` hears the first such path. */
export async function runAppGuard(stdin: string, log: (m: string) => Promise<void>, env: GuardEnv | GuardDeps = defaultGuardDeps(), bot = '', onReadBlock?: (target: string) => Promise<void>, onSlowDisk?: (path: string, target: string) => Promise<void>): Promise<{ code: number; stderr: string }> {
  let input: unknown
  let bounded = boundedBy(Date.now() + AFTER_MS)
  try {
    input = JSON.parse(stdin)
  } catch (err) {
    await bounded(() => log(`app-guard: could not read the tool call, allowing it (${err instanceof Error ? err.message : String(err)})`))
    return { code: 0, stderr: '' }
  }
  const who = bot ? `agent ${bot}` : 'an agent'
  const tool = input && typeof input === 'object' ? String((input as { tool_name?: unknown }).tool_name ?? '?') : '?'
  // Which agent, which tool, what (shortened): the owner asked to know who caused a block.
  const ti = (input && typeof input === 'object' ? (input as { tool_input?: Record<string, unknown> }).tool_input : undefined) ?? {}
  const target = String(ti.command ?? ti.file_path ?? ti.path ?? ti.pattern ?? '').replace(/\s+/g, ' ').slice(0, 120)
  let r: GuardResult
  let unresolved: string[]
  try {
    ({ result: r, unresolved } = 'resolve' in env ? await decideToolCallTimed(input, env) : decideWithUnresolved(input, env))
  } catch (err) {
    if (err instanceof Unresolved) {
      // Not reachable through decideWithUnresolved; if it ever is, refuse rather than allow.
      ({ result: r, unresolved } = { result: { block: true, unchecked: err.path, reason: `Blocked by seeyourai: ${unresolvedReason(err.path)}.` }, unresolved: [err.path] })
    } else {
      await bounded(() => log(`app-guard: could not read the tool call, allowing it (${err instanceof Error ? err.message : String(err)})`))
      return { code: 0, stderr: '' }
    }
  }
  bounded = boundedBy(Date.now() + AFTER_MS)
  if (unresolved.length) {
    const secs = 'budgetMs' in env ? ` within ${(env.budgetMs / 1000).toFixed(1)} s` : ''
    await bounded(() => log(`app-guard: the disk did not answer${secs} for ${unresolved.slice(0, 3).join(', ')}${unresolved.length > 3 ? ` and ${unresolved.length - 3} more` : ''}; ${who} was ${r.unchecked ? 'refused' : 'blocked for another reason'} on ${tool}: ${target}. macOS may be showing a permission question for that drive.`))
    if (onSlowDisk) await bounded(() => onSlowDisk(unresolved[0]!, target))
  }
  if (!r.block) return { code: 0, stderr: '' }
  if (!r.unchecked) await bounded(() => log(`app-guard: ${who} was blocked on ${tool}${r.read ? ' (read guard)' : ''}: ${target}. ${r.reason}`))
  if (r.read && onReadBlock) await bounded(() => onReadBlock(target))
  return { code: 2, stderr: r.reason ?? 'Blocked by seeyourai.' }
}
