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
    const first = words[0] ?? ''
    if (first === 'cd' && words[1]) { cwd = expand(words[1], cwd, env); continue }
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
  } else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = [ti.file_path, ti.notebook_path, ti.path].find((x): x is string => typeof x === 'string' && !!x)
    if (p && isProtected(expand(p, cwd, env), env)) r = { block: true, reason: `${tool} would change an application: ${p}` }
  }
  return r.block ? { block: true, reason: `Blocked by seeyourai: ${r.reason}. ${ask}` } : ALLOW
}

/** The hook entry point: the tool call JSON on stdin. 2 = blocked (stderr tells the agent); anything unreadable fails open. */
export async function runAppGuard(stdin: string, log: (m: string) => Promise<void>, env: GuardEnv = defaultGuardEnv()): Promise<{ code: number; stderr: string }> {
  let input: unknown
  try {
    input = JSON.parse(stdin)
    const r = decideToolCall(input, env)
    if (!r.block) return { code: 0, stderr: '' }
    const tool = (input as { tool_name?: string }).tool_name ?? '?'
    await log(`app-guard: blocked a ${tool} call. ${r.reason}`).catch(() => {})
    return { code: 2, stderr: r.reason ?? 'Blocked by seeyourai.' }
  } catch (err) {
    await log(`app-guard: could not read the tool call, allowing it (${err instanceof Error ? err.message : String(err)})`).catch(() => {})
    return { code: 0, stderr: '' }
  }
}
