// The app guard: an agent must never write into an INSTALLED application without the owner's yes.
// `seeyourai internal app-guard` is a PreToolUse hook that reads the tool call (JSON on stdin)
// and blocks writes under /Applications, /System/Applications and ~/Applications. A .app bundle
// anywhere else (a project's build output) is not protected. Reading, listing, and running a
// program inside a bundle are allowed. Pure decision code: no network.
//
// Known gaps (a heuristic over shell text, not a sandbox): `ls /Applications | xargs rm`, paths
// built from variables ($VAR, command substitution), and writes by interpreters (osascript,
// python -c, node -e). The rule file telling the agent to ask the owner is the main defence.

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

export interface GuardEnv {
  home: string
  /** Protected application folders (resolved). */
  roots: string[]
  realpath: (p: string) => string
}

export function defaultGuardEnv(): GuardEnv {
  const home = homedir()
  return { home, roots: ['/Applications', '/System/Applications', join(home, 'Applications')], realpath: p => realpathSync(p) }
}

export interface GuardResult {
  block: boolean
  reason?: string
  /** A read-guard block: the message says what to do instead, not "ask the owner". */
  read?: boolean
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

/** The folders a walk must never be rooted at (lexical and real): the home, every folder above it, ~/Library. */
function broadRoots(env: GuardEnv): Set<string> {
  const out = new Set<string>()
  for (const h of new Set([env.home, (() => { try { return env.realpath(env.home) } catch { return env.home } })()])) {
    out.add(join(h, 'Library'))
    for (let d = h; ; d = dirname(d)) { out.add(d); if (d === dirname(d)) break }
  }
  return out
}

function containerRoots(env: GuardEnv): string[] {
  const homes = new Set([env.home])
  try { homes.add(env.realpath(env.home)) } catch { /* no such home */ }
  return [...homes].flatMap(h => CONTAINER_DIRS.map(d => join(h, d)))
}

const inContainer = (p: string, env: GuardEnv): boolean => containerRoots(env).some(r => p === r || p.startsWith(r + sep))

/** A path (no glob) that is, or resolves under, another app's container. Lexical first, so a container is never touched. */
function isContainerPath(path: string, env: GuardEnv): boolean {
  if (inContainer(path, env)) return true
  return inContainer(resolveReal(path, env), env)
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
    if (walk && broadRoots(env).has(g.dir)) return `\`${word}\` starts a walk over the home folder or ~/Library`
    return isContainerPath(g.dir, env) ? `\`${word}\` is in another app's container` : null
  }
  if (isContainerPath(abs, env)) return `\`${word}\` is another app's container`
  if (walk && (broadRoots(env).has(abs) || broadRoots(env).has(resolveReal(abs, env)))) return `\`${word}\` is a walk over the home folder or ~/Library`
  return null
}

// grep/rg options that take a value. Short: one letter of a cluster; the value is the rest of the cluster, else the next word.
const GREP_SHORT_VALUE = new Set('efABCmdD')
const RG_SHORT_VALUE = new Set('efEmjgdtTABCMr')
type LongKind = 'pattern' | 'pattern-file' | 'file' | 'value' | 'dirs' | 'recursive' | 'no-pattern'
const GREP_LONG: Record<string, LongKind> = {
  regexp: 'pattern', file: 'pattern-file', 'exclude-from': 'file', directories: 'dirs', recursive: 'recursive', 'dereference-recursive': 'recursive',
  'after-context': 'value', 'before-context': 'value', 'max-count': 'value', devices: 'value', include: 'value', exclude: 'value',
  'exclude-dir': 'value', 'include-dir': 'value', label: 'value', 'binary-files': 'value', 'group-separator': 'value',
}
const RG_LONG: Record<string, LongKind> = {
  regexp: 'pattern', file: 'pattern-file', 'ignore-file': 'file', pre: 'file', files: 'no-pattern', 'type-list': 'no-pattern',
  ...Object.fromEntries(['pre-glob', 'dfa-size-limit', 'encoding', 'engine', 'max-count', 'regex-size-limit', 'threads', 'glob', 'iglob',
    'max-depth', 'maxdepth', 'max-filesize', 'type', 'type-not', 'type-add', 'type-clear', 'after-context', 'before-context', 'color', 'colors',
    'context', 'context-separator', 'field-context-separator', 'field-match-separator', 'hostname-bin', 'hyperlink-format', 'max-columns',
    'path-separator', 'replace', 'sort', 'sortr', 'generate'].map(k => [k, 'value' as LongKind])),
}

/** What one grep/rg reading of the arguments says: which words are search patterns, which are the paths it reads. */
interface SearchRead { recursive: boolean; patterns: Set<number>; paths: string[]; values: string[] }

/** One left-to-right parse of grep/egrep/fgrep/rg arguments (`rest` = the words after the command), like the tools' own
 * option parser. `permute`: options may follow operands (GNU and BSD getopt_long); otherwise parsing stops at the first operand.
 * An option's value is never itself read as an option; `--` ends options; -e values are patterns, -f values are files. */
function readSearchArgs(rg: boolean, rest: string[], permute: boolean): SearchRead {
  const shortValue = rg ? RG_SHORT_VALUE : GREP_SHORT_VALUE
  const long = rg ? RG_LONG : GREP_LONG
  const patterns = new Set<number>()
  const values: string[] = []
  const operands: number[] = []
  let recursive = rg
  let patternGiven = false
  let noPattern = false
  let optionsOver = false
  // A long name: exact, or (grep only, like getopt_long) an unambiguous prefix. Unknown or ambiguous: a flag with no value,
  // so the next word stays an operand (at worst a pattern is judged as a path, which only blocks more).
  const longKind = (name: string): LongKind | 'flag' => {
    if (long[name]) return long[name]!
    if (rg || name.length < 2) return 'flag'
    const hits = Object.keys(long).filter(k => k.startsWith(name))
    const kinds = new Set(hits.map(k => long[k]!))
    return kinds.size === 1 ? [...kinds][0]! : 'flag'
  }
  // A value: a pattern is never judged as a path; every other value (a -f file, a glob, a number) is, like any word.
  const take = (kind: LongKind, value: string | undefined, at: number) => {
    if (kind === 'pattern' || kind === 'pattern-file') patternGiven = true
    if (value === undefined) return
    if (kind === 'pattern') patterns.add(at)
    else values.push(value)
    if (kind === 'dirs' && value !== 'read' && value !== 'skip') recursive = true
  }
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i]!
    if (/^&?>>?\|?$/.test(w)) continue
    if (optionsOver || !isFlag(w)) { operands.push(i); if (!permute) optionsOver = true; continue }
    if (w === '--') { optionsOver = true; continue }
    if (w.startsWith('--')) {
      const eq = w.indexOf('=')
      const name = w.slice(2, eq < 0 ? undefined : eq)
      const kind = longKind(name)
      if (kind === 'recursive') recursive = true
      else if (kind === 'no-pattern') noPattern = true
      else if (kind !== 'flag') {
        if (eq >= 0) take(kind, w.slice(eq + 1), i)
        else { i++; take(kind, rest[i], i) }
      }
      continue
    }
    for (let k = 1; k < w.length; k++) {
      const c = w[k]!
      if (shortValue.has(c)) {
        const kind: LongKind = c === 'e' ? 'pattern' : c === 'f' ? 'pattern-file' : c === 'd' && !rg ? 'dirs' : 'value'
        const attached = w.slice(k + 1)
        if (attached) take(kind, attached, i)
        else { i++; take(kind, rest[i], i) }
        break
      }
      if (!rg && (c === 'r' || c === 'R')) recursive = true
    }
  }
  let paths = operands
  if (!patternGiven && !noPattern && operands.length) { patterns.add(operands[0]!); paths = operands.slice(1) }
  return { recursive, patterns, paths: paths.map(i => rest[i]!), values }
}

/** The read guard for one simple command: containers, mdfind, and recursive walks from a broad root. */
function readGuard(words: string[], cwd: string, env: GuardEnv): string | null {
  const ci = commandIndex(words)
  const cmd = ci < 0 ? null : commandName(words[ci]!)
  if (cmd === 'mdfind') return '`mdfind` searches every app\'s data, containers included'
  const walker = cmd !== null && WALKERS.has(cmd) ? cmd : null
  const at = ci
  let roots: string[] = []
  // grep/rg: words that are only a search pattern (never judged as a path), and option values glued to their flag
  // (`-fFILE`, `--file=FILE`), which are judged on their own.
  let patternWords = new Set<number>()
  let values: string[] = []
  if (walker) {
    const rest = words.slice(at + 1)
    if (walker.endsWith('grep') || walker === 'rg') {
      // Read the arguments both ways a real parser might (options after operands, or not) and keep the stricter answer:
      // a word is a pattern only if both say so; a path either reads is a root.
      const both = [readSearchArgs(walker === 'rg', rest, true), readSearchArgs(walker === 'rg', rest, false)]
      patternWords = new Set([...both[0]!.patterns].filter(i => both[1]!.patterns.has(i)).map(i => i + at + 1))
      values = both.flatMap(r => r.values)
      if (both.some(r => r.recursive)) {
        roots = [...new Set(both.flatMap(r => r.paths))]
        if (both.some(r => !r.paths.length)) roots.push(cwd)
      }
    } else {
      const plain = rest.filter(x => !isFlag(x) && !/^&?>>?\|?$/.test(x))
      const flags = rest.filter(isFlag)
      const recursive = walker === 'find' ? !shallowFind(rest) : walker !== 'ls' || flags.some(f => /^-[a-zA-Z]*R/.test(f) || f === '--recursive')
      if (recursive) {
        if (walker === 'find') {
          const i = rest.findIndex(x => isFlag(x) || x === '!' || x === '(')
          roots = rest.slice(0, i < 0 ? rest.length : i).filter(x => !isFlag(x))
        } else {
          // `fd x ~`: the first plain word is the pattern.
          roots = PATTERN_FIRST.has(walker) ? plain.slice(1) : plain
        }
        if (!roots.length) roots = [cwd]
      }
    }
  }
  for (const [i, w] of words.entries()) {
    if (i === 0 || patternWords.has(i)) continue
    if (/^&?>>?\|?$/.test(w)) continue
    const p = readProblem(w, cwd, env, roots.includes(w))
    if (p) return p
  }
  for (const v of values) { const p = readProblem(v, cwd, env, false); if (p) return p }
  for (const r of roots) if (r === cwd) { const p = readProblem(cwd, cwd, env, true); if (p) return `a walk with no folder named starts in the current folder: ${p}` }
  return null
}

const ALLOW: GuardResult = { block: false }

/** Realpath of the nearest existing ancestor, with the rest appended. */
function resolveReal(p: string, env: GuardEnv): string {
  let cur = p
  const rest: string[] = []
  for (let i = 0; i < 64; i++) {
    try {
      return join(env.realpath(cur), ...rest.reverse())
    } catch {
      const parent = dirname(cur)
      if (parent === cur) break
      rest.push(cur.slice(parent.length).replace(/^\/+/, ''))
      cur = parent
    }
  }
  return p
}

function isProtected(path: string, env: GuardEnv): boolean {
  const roots = new Set<string>()
  for (const r of env.roots) {
    roots.add(r)
    try { roots.add(env.realpath(r)) } catch { /* not there */ }
  }
  const real = resolveReal(path, env)
  for (const p of [path, real]) {
    for (const r of roots) if (p === r || p.startsWith(r + sep)) return true
  }
  return false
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

export function decideToolCall(input: unknown, env: GuardEnv = defaultGuardEnv()): GuardResult {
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

/** The hook entry point: the tool call JSON on stdin. 2 = blocked (stderr tells the agent); anything unreadable fails open. */
export async function runAppGuard(stdin: string, log: (m: string) => Promise<void>, env: GuardEnv = defaultGuardEnv(), bot = '', onReadBlock?: (target: string) => Promise<void>): Promise<{ code: number; stderr: string }> {
  let input: unknown
  try {
    input = JSON.parse(stdin)
    const r = decideToolCall(input, env)
    if (!r.block) return { code: 0, stderr: '' }
    const tool = (input as { tool_name?: string }).tool_name ?? '?'
    // Which agent, which tool, what (shortened): the owner asked to know who caused a block.
    const ti = (input as { tool_input?: Record<string, unknown> }).tool_input ?? {}
    const target = String(ti.command ?? ti.file_path ?? ti.path ?? ti.pattern ?? '').replace(/\s+/g, ' ').slice(0, 120)
    await log(`app-guard: ${bot ? `agent ${bot}` : 'an agent'} was blocked on ${tool}${r.read ? ' (read guard)' : ''}: ${target}. ${r.reason}`).catch(() => {})
    if (r.read && onReadBlock) await onReadBlock(target).catch(() => {})
    return { code: 2, stderr: r.reason ?? 'Blocked by seeyourai.' }
  } catch (err) {
    await log(`app-guard: could not read the tool call, allowing it (${err instanceof Error ? err.message : String(err)})`).catch(() => {})
    return { code: 0, stderr: '' }
  }
}
