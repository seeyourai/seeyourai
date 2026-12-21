// The Claude Code adapter (link/tool-adapter.ts): makes a plain `claude` started in a folder BE the agent, in place,
// with three things, all in files that are never committed:
//
//   CLAUDE.local.md              a block between marker lines that imports the agent's SOUL.md and instructions file
//                                (`@/full/path`: Claude Code follows imports in CLAUDE.local.md as in CLAUDE.md, so the
//                                agent's own files stay the one copy and a changed rule reaches the next session)
//   .claude/settings.local.json  two hooks (SessionStart: `brain brief`, UserPromptSubmit: `brain mail-notice`), and
//                                Claude Code's own memory pointed at the agent's inbox, so what it saves waits for the owner
//   .git/info/exclude            CLAUDE.local.md and settings.local.json, when the folder is a git repo and they are not ignored
//
// Unlink takes out exactly that. The owner's own text and settings stay as they were, byte for byte: the block is
// cut out with the one separator link added, a settings file nobody touched since link is put back from a copy, and
// a settings file the owner edited since loses only our hooks and our two keys (each back to what it was).

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { SOUL_FILE, SOUL_IMPORT } from '../brain/soul.ts'
import { BrainLinkError } from './link-place.ts'
import type { Changed } from './folder-records.ts'
import type { AdapterLinkOpts, AdapterStatus, AdapterUnlinkOpts, ToolAdapter } from './tool-adapter.ts'

export const LOCAL_MD = 'CLAUDE.local.md'
export const SETTINGS_REL = join('.claude', 'settings.local.json')
export const BLOCK_END = '<!-- end seeyourai brain link -->'
const BLOCK_START_RE = /^<!-- seeyourai brain link: [^\n]*? -->\n/m
export const blockStart = (agent: string): string => `<!-- seeyourai brain link: ${agent} -->`

/** What the two hooks run. Our entries are found again by these words, so nothing else is added to a hook. */
export const briefCommand = (agent: string): string => `seeyourai brain brief --agent ${agent}`
export const noticeCommand = (agent: string): string => `seeyourai brain mail-notice --agent ${agent}`
const OUR_COMMAND = /^seeyourai brain (brief|mail-notice) --agent [A-Za-z0-9._-]+$/
const HOOKS = [['SessionStart', briefCommand], ['UserPromptSubmit', noticeCommand]] as const
/** Seconds a hook may take; the commands finish far sooner. */
const HOOK_TIMEOUT_S = 10

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** A plain file's text, null when it is not there; refuses a link or anything that is not a file. */
async function readPlain(file: string): Promise<string | null> {
  const st = await lstat(file).catch(() => null)
  if (!st) return null
  if (st.isSymbolicLink() || !st.isFile()) throw new BrainLinkError(`${file} is a link or not a plain file: refused, nothing written`)
  return readFile(file, 'utf8')
}

// ---------------------------------------------------------------- CLAUDE.local.md

/** The block: the agent's soul and its instructions, by import. A file the agent does not have is not imported. */
export function blockText(o: { agent: string; agentDir: string }): string {
  const imports: string[] = []
  const soul = join(o.agentDir, SOUL_FILE)
  const ins = instructionsFileIn(o.agentDir)
  // The instructions already pull the soul in (`@SOUL.md`): a second import would read it twice.
  const insPulls = ins !== null && readFileSafe(join(o.agentDir, ins)).split('\n').some(l => l.trim() === SOUL_IMPORT)
  if (existsSync(soul) && !insPulls) imports.push(`@${soul}`)
  if (ins) imports.push(`@${join(o.agentDir, ins)}`)
  if (!imports.length) throw new BrainLinkError(`${o.agent} has no ${SOUL_FILE} and no instructions file in ${o.agentDir}, so there is nothing to link`)
  return [
    blockStart(o.agent),
    `This folder is linked to ${o.agent}'s brain: in this session you are ${o.agent}. Below are its soul and its rules; they come from its own files.`,
    `What you learn is never saved straight into the brain: it waits as a proposal for ${o.agent}'s owner to keep or drop (seeyourai learn, seeyourai brain suggest ${o.agent}).`,
    ...imports,
    BLOCK_END,
    '',
  ].join('\n')
}

function readFileSafe(p: string): string { try { return readFileSync(p, 'utf8') } catch { return '' } }

/** What goes between the owner's text and the block: nothing, a line break, or a blank line. */
const separatorFor = (existing: string): string => (existing === '' || existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n')

async function linkBlock(o: AdapterLinkOpts): Promise<Changed> {
  const file = join(o.dir, LOCAL_MD)
  const existing = await readPlain(file)
  if (existing !== null && BLOCK_START_RE.test(existing)) throw new BrainLinkError(`${file} already holds a brain link block that seeyourai has no record of: remove that block yourself, then link again`)
  const block = blockText(o)
  const sepText = separatorFor(existing ?? '')
  if (existing === null) await writeFile(file, block, { flag: 'wx' })
  else await writeFile(file, existing + sepText + block)
  return { file, what: 'added the soul and rules block', undo: { kind: 'block', created: existing === null, sep: sepText } }
}

async function unlinkBlock(dir: string, c: Changed): Promise<Changed | null> {
  const file = join(dir, LOCAL_MD)
  const text = await readPlain(file)
  if (text === null) return null
  const m = BLOCK_START_RE.exec(text)
  const endAt = m ? text.indexOf(BLOCK_END, m.index) : -1
  if (!m || endAt < 0) return null
  let from = m.index
  let to = endAt + BLOCK_END.length
  if (text[to] === '\n') to += 1
  const sepText = typeof c.undo?.sep === 'string' ? c.undo.sep : ''
  if (sepText && text.slice(from - sepText.length, from) === sepText) from -= sepText.length
  const rest = text.slice(0, from) + text.slice(to)
  if (c.undo?.created === true && rest.trim() === '') await unlink(file)
  else await writeFile(file, rest)
  return { file, what: 'removed the soul and rules block' }
}

// ---------------------------------------------------------------- .claude/settings.local.json

const KEYS = (inbox: string): Json => ({ autoMemoryDirectory: inbox, autoDreamEnabled: false })

const ownsHook = (h: unknown): boolean => isObj(h) && typeof h.command === 'string' && OUR_COMMAND.test(h.command)

/** The settings with our hooks taken out of every event, and any group or event that held only ours. */
function withoutOurHooks(settings: Json): Json {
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

async function linkSettings(o: AdapterLinkOpts): Promise<Changed> {
  const file = join(o.dir, SETTINGS_REL)
  const original = await readPlain(file)
  let settings: Json = {}
  if (original !== null) {
    let v: unknown
    try { v = JSON.parse(original) } catch { throw new BrainLinkError(`${file} is not valid JSON: fix it first, then link again (nothing written)`) }
    if (!isObj(v)) throw new BrainLinkError(`${file} is not a JSON object: fix it first, then link again (nothing written)`)
    settings = v
  }
  const set = KEYS(o.memoryInbox)
  const prev: Json = {}
  for (const k of Object.keys(set)) prev[k] = Object.hasOwn(settings, k) ? { had: true, value: settings[k] } : { had: false }
  const clean = withoutOurHooks(settings)
  const hooks: Json = isObj(clean.hooks) ? { ...clean.hooks } : {}
  for (const [event, command] of HOOKS) {
    const groups = Array.isArray(hooks[event]) ? hooks[event] as unknown[] : []
    hooks[event] = [...groups, { hooks: [{ type: 'command', command: command(o.agent), timeout: HOOK_TIMEOUT_S }] }]
  }
  const text = JSON.stringify({ ...clean, ...set, hooks }, null, 2) + '\n'
  const claudeDir = join(o.dir, '.claude')
  const madeDir = !existsSync(claudeDir)
  await mkdir(claudeDir, { recursive: true })
  await writeFile(file, text)
  return { file, what: 'added the brief and mail hooks and pointed Claude Code\'s memory at the inbox', undo: { kind: 'settings', original, wrote: sha(text), set, prev, madeDir } }
}

async function unlinkSettings(dir: string, c: Changed): Promise<Changed | null> {
  const file = join(dir, SETTINGS_REL)
  const text = await readPlain(file)
  if (text === null) return null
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
  return { file, what: 'removed the hooks and the memory setting' }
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

async function linkExclude(o: AdapterLinkOpts): Promise<Changed | null> {
  const top = repoTop(o.dir)
  const excl = top ? excludeFileOf(top) : null
  if (!top || !excl) return null
  const lines: string[] = []
  for (const f of [LOCAL_MD, SETTINGS_REL]) {
    if (ignored(o.dir, f)) continue
    lines.push(`/${relative(top, join(o.dir, f)).split(sep).join('/')}`)
  }
  if (!lines.length) return null
  const existing = await readPlain(excl)
  const added = `${existing !== null && existing !== '' && !existing.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`
  await mkdir(dirname(excl), { recursive: true })
  await writeFile(excl, (existing ?? '') + added)
  return { file: excl, what: `kept ${lines.length === 2 ? 'both files' : lines[0]} out of git`, undo: { kind: 'exclude', added, lines, created: existing === null } }
}

async function unlinkExclude(c: Changed): Promise<Changed | null> {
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

// ---------------------------------------------------------------- the adapter

export const claudeAdapter: ToolAdapter = {
  tool: 'claude',

  async link(o: AdapterLinkOpts): Promise<Changed[]> {
    // A part that fails undoes the parts before it, so a refused link leaves the folder as it was.
    const done: Changed[] = []
    try {
      done.push(await linkBlock(o))
      done.push(await linkSettings(o))
      const ex = await linkExclude(o)
      if (ex) done.push(ex)
      return done
    } catch (e) {
      await claudeAdapter.unlink({ dir: o.dir, changed: done }).catch(() => {})
      throw e
    }
  },

  async unlink(o: AdapterUnlinkOpts): Promise<Changed[]> {
    const undone: Changed[] = []
    for (const c of o.changed) {
      const kind = c.undo?.kind
      const r = kind === 'block' ? await unlinkBlock(o.dir, c) : kind === 'settings' ? await unlinkSettings(o.dir, c) : kind === 'exclude' ? await unlinkExclude(c) : null
      if (r) undone.push(r)
    }
    return undone
  },

  async status(o: { dir: string; agent: string }): Promise<AdapterStatus> {
    const problems: string[] = []
    const md = await readPlain(join(o.dir, LOCAL_MD)).catch(() => null)
    if (!md || !md.includes(blockStart(o.agent)) || !md.includes(BLOCK_END)) problems.push(`${LOCAL_MD} has no ${o.agent} block`)
    const raw = await readPlain(join(o.dir, SETTINGS_REL)).catch(() => null)
    let settings: unknown = null
    try { settings = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
    const hooks = isObj(settings) && isObj(settings.hooks) ? settings.hooks : {}
    for (const [event, command] of HOOKS) {
      const groups = Array.isArray(hooks[event]) ? hooks[event] as unknown[] : []
      const has = groups.some(g => isObj(g) && Array.isArray(g.hooks) && g.hooks.some(h => isObj(h) && h.command === command(o.agent)))
      if (!has) problems.push(`${SETTINGS_REL} has no ${event} hook for ${o.agent}`)
    }
    return { linked: problems.length === 0, problems }
  },
}
