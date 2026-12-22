// What every tool's folder adapter shares (claude-adapter.ts, codex-adapter.ts): reading a plain file, merging our two
// hooks into a tool's JSON hooks file and taking them out again, and the lines in `.git/info/exclude`. Each tool's own
// files and keys stay in its adapter; the rules for "the owner's text comes back byte for byte" live here once.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import type { Changed } from './folder-records.ts'
import { BrainLinkError } from './link-place.ts'
import type { AdapterLinkOpts } from './tool-adapter.ts'

export type Json = Record<string, unknown>
export const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)
export const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

/** What the hooks run. Our entries are found again by these words, so nothing else is added to a hook. */
export const briefCommand = (agent: string): string => `seeyourai brain brief --agent ${agent}`
export const briefWithSoulCommand = (agent: string): string => `seeyourai brain brief --agent ${agent} --soul`
export const noticeCommand = (agent: string): string => `seeyourai brain mail-notice --agent ${agent}`
const OUR_COMMAND = /^seeyourai brain (brief|mail-notice) --agent [A-Za-z0-9._-]+( --soul)?$/
/** Room for the soul, the rules and the brief of a tool that cannot import them (Codex), in its tokens; its default is about 2,500. */
export const SOUL_CONTEXT_LIMIT = 8000
/** Seconds a hook may take; the commands finish far sooner. */
export const HOOK_TIMEOUT_S = 10

/** A plain file's text, null when it is not there; refuses a link or anything that is not a file. */
export async function readPlain(file: string): Promise<string | null> {
  const st = await lstat(file).catch(() => null)
  if (!st) return null
  if (st.isSymbolicLink() || !st.isFile()) throw new BrainLinkError(`${file} is a link or not a plain file: refused, nothing written`)
  return readFile(file, 'utf8')
}

// ---------------------------------------------------------------- a JSON file with hooks

export interface HookEntry {
  event: string
  command: string
  /** More fields on the hook handler (a tool's own limits). */
  extra?: Json
}

const ownsHook = (h: unknown): boolean => isObj(h) && typeof h.command === 'string' && OUR_COMMAND.test(h.command)

/** The JSON with our hooks taken out of every event, and any group or event that held only ours. */
export function withoutOurHooks(settings: Json): Json {
  const hooks = settings.hooks
  if (!isObj(hooks)) return settings
  const left: Json = {}
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) { left[event] = groups; continue }
    const kept = groups.flatMap((g: unknown) => {
      if (!isObj(g) || !Array.isArray(g.hooks) || !g.hooks.some(ownsHook)) return [g]
      const rest = g.hooks.filter(h => !ownsHook(h))
      return rest.length ? [{ ...g, hooks: rest }] : []
    })
    if (kept.length) left[event] = kept
  }
  const { hooks: _drop, ...others } = settings
  return Object.keys(left).length ? { ...others, hooks: left } : others
}

/** Whether the file's JSON has `command` as a hook on `event`. */
export const hasHook = (json: unknown, event: string, command: string): boolean => {
  const hooks = isObj(json) && isObj(json.hooks) ? json.hooks : {}
  const groups = Array.isArray(hooks[event]) ? hooks[event] as unknown[] : []
  return groups.some(g => isObj(g) && Array.isArray(g.hooks) && g.hooks.some(h => isObj(h) && h.command === command))
}

/** Our hooks (and the tool's `set` keys, when it has any) merged into the JSON file `rel` of the folder. */
export async function linkHooksFile(o: AdapterLinkOpts, rel: string, hooks: readonly HookEntry[], set: Json, what: string): Promise<Changed> {
  const file = join(o.dir, rel)
  const original = await readPlain(file)
  let settings: Json = {}
  if (original !== null) {
    let v: unknown
    try { v = JSON.parse(original) } catch { throw new BrainLinkError(`${file} is not valid JSON: fix it first, then link again (nothing written)`) }
    if (!isObj(v)) throw new BrainLinkError(`${file} is not a JSON object: fix it first, then link again (nothing written)`)
    settings = v
  }
  const prev: Json = {}
  for (const k of Object.keys(set)) prev[k] = Object.hasOwn(settings, k) ? { had: true, value: settings[k] } : { had: false }
  const clean = withoutOurHooks(settings)
  const merged: Json = isObj(clean.hooks) ? { ...clean.hooks } : {}
  for (const h of hooks) {
    const groups = Array.isArray(merged[h.event]) ? merged[h.event] as unknown[] : []
    merged[h.event] = [...groups, { hooks: [{ type: 'command', command: h.command, timeout: HOOK_TIMEOUT_S, ...h.extra }] }]
  }
  const text = JSON.stringify({ ...clean, ...set, hooks: merged }, null, 2) + '\n'
  const dir = dirname(file)
  const madeDir = !existsSync(dir)
  await mkdir(dir, { recursive: true })
  await writeFile(file, text)
  return { file, what, undo: { kind: 'settings', original, wrote: sha(text), set, prev, madeDir } }
}

/**
 * When the folder that holds `file` (`.claude`, `.codex`) has become a link, unlink writes nothing into what it leads
 * to: it refuses while `stillThere` says our part (`what`) is in the file, and is done (true) once the person took it
 * out. False when the folder is no link.
 */
export function doneThroughLink(file: string, what: string, stillThere: () => boolean): boolean {
  const dir = dirname(file)
  const linked = linkedPart(dirname(dir), basename(dir))
  if (!linked) return false
  if (!stillThere()) return true
  throw new BrainLinkError(`${linkedSays(linked)}. Nothing was written: take ${what} out of ${file} yourself, then unlink again`)
}

/** Our part of a hooks file: a hook of ours, or the memory folder link set. Text that cannot be read as JSON may hold it. */
function holdsOurPart(text: string, inbox: unknown): boolean {
  let v: unknown
  try { v = JSON.parse(text) } catch { return true }
  if (!isObj(v)) return false
  if (typeof inbox === 'string' && v.autoMemoryDirectory === inbox) return true
  const hooks = isObj(v.hooks) ? v.hooks : {}
  return Object.values(hooks).some(groups => Array.isArray(groups) && groups.some(g => isObj(g) && Array.isArray(g.hooks) && g.hooks.some(ownsHook)))
}

export function hooksDoneThroughLink(c: Changed, text: string): boolean {
  const inbox = isObj(c.undo?.set) ? c.undo.set.autoMemoryDirectory : undefined
  const what = inbox === undefined ? 'the seeyourai hooks' : 'the seeyourai hooks and autoMemoryDirectory'
  return doneThroughLink(c.file, what, () => holdsOurPart(text, inbox))
}

/** Takes our part out of the file link wrote. */
export async function unlinkHooksFile(c: Changed, what: string): Promise<Changed | null> {
  const file = c.file
  const text = await readPlain(file)
  if (text === null || hooksDoneThroughLink(c, text)) return null
  const u = c.undo ?? {}
  const original = typeof u.original === 'string' ? u.original : null
  if (sha(text) === u.wrote) {
    // Nobody touched it since link: the owner's file comes back exactly as it was (or goes, when link made it).
    if (original === null) await unlink(file)
    else await writeFile(file, original)
  } else {
    let v: unknown
    try { v = JSON.parse(text) } catch { throw new BrainLinkError(`${file} is not valid JSON now: take our hooks and keys out yourself`) }
    if (!isObj(v)) throw new BrainLinkError(`${file} is not a JSON object now: take our hooks and keys out yourself`)
    const settings: Json = { ...withoutOurHooks(v) }
    const set = isObj(u.set) ? u.set : {}
    const prev = isObj(u.prev) ? u.prev : {}
    for (const [k, mine] of Object.entries(set)) {
      if (!Object.hasOwn(settings, k) || JSON.stringify(settings[k]) !== JSON.stringify(mine)) continue // the owner changed it since: theirs now
      const p = prev[k]
      if (isObj(p) && p.had === true) settings[k] = p.value
      else delete settings[k]
    }
    if (original === null && Object.keys(settings).length === 0) await unlink(file)
    else await writeFile(file, JSON.stringify(settings, null, 2) + '\n')
  }
  if (u.madeDir === true) await rmdir(dirname(file)).catch(() => {})
  return { file, what }
}

// ---------------------------------------------------------------- .git/info/exclude

/** The top of the git repository `dir` is in, or null. */
function repoTop(dir: string): string | null {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at
    if (dirname(at) === at) return null
  }
}

/** The repository's own folder (a worktree's `.git` is a file that points to it) and the folder its `info/exclude` is in. */
function excludeFileOf(top: string): string | null {
  const dotGit = join(top, '.git')
  try {
    const st = readFileSync(dotGit, 'utf8') // a file: a worktree or a submodule
    const m = /^gitdir:\s*(.+)$/m.exec(st)
    if (!m) return null
    const gitdir = resolve(top, m[1]!.trim())
    const common = readFileSync(join(gitdir, 'commondir'), 'utf8').trim()
    return join(isAbsolute(common) ? common : resolve(gitdir, common), 'info', 'exclude')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EISDIR') return join(dotGit, 'info', 'exclude')
    // A worktree's gitdir without commondir is the repository itself.
    try {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))
      return m ? join(resolve(top, m[1]!.trim()), 'info', 'exclude') : null
    } catch { return null }
  }
}

/** Whether git already ignores `path` (relative to `dir`). When git cannot say, no. */
function ignored(dir: string, path: string): boolean {
  const r = spawnSync('git', ['check-ignore', '-q', '--', path], { cwd: dir, stdio: 'ignore', timeout: 5000 })
  return r.status === 0
}

/** Whether git tracks `path` (relative to `dir`). When git cannot say, no. */
export function tracked(dir: string, path: string): boolean {
  const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', path], { cwd: dir, stdio: 'ignore', timeout: 5000 })
  return r.status === 0
}

/** Adds the folder's `files` to the repository's exclude list, except those git already ignores. Null when there is nothing to add. */
export async function linkExclude(o: AdapterLinkOpts, files: readonly string[]): Promise<Changed | null> {
  const top = repoTop(o.dir)
  const excl = top ? excludeFileOf(top) : null
  if (!top || !excl) return null
  const lines: string[] = []
  for (const f of files) {
    if (ignored(o.dir, f)) continue
    lines.push(`/${relative(top, join(o.dir, f)).split(sep).join('/')}`)
  }
  if (!lines.length) return null
  const existing = await readPlain(excl)
  const added = `${existing !== null && existing !== '' && !existing.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`
  await mkdir(dirname(excl), { recursive: true })
  await writeFile(excl, (existing ?? '') + added)
  return { file: excl, what: `kept ${lines.length === 2 ? 'both files' : lines.length === 1 ? lines[0] : `${lines.length} files`} out of git`, undo: { kind: 'exclude', added, lines, created: existing === null } }
}

export async function unlinkExclude(c: Changed): Promise<Changed | null> {
  const text = await readPlain(c.file)
  if (text === null) return null
  const added = typeof c.undo?.added === 'string' ? c.undo.added : ''
  const lines = Array.isArray(c.undo?.lines) ? c.undo.lines.filter((l): l is string => typeof l === 'string') : []
  let rest: string
  if (added && text.endsWith(added)) rest = text.slice(0, text.length - added.length)
  else rest = text.split('\n').filter(l => !lines.includes(l)).join('\n')
  if (c.undo?.created === true && rest.trim() === '') await unlink(c.file)
  else await writeFile(c.file, rest)
  return { file: c.file, what: 'took our lines out of git\'s exclude list' }
}
