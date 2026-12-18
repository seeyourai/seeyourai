// Renaming a board's prefix (`task-12` -> `help-12`): the config, every card file's name and `id:`,
// and the ids other cards name in `dependencies`, `references`, `subtasks` and `parent_task_id`.
//
// The numbers do not change. Nothing else in a card is touched: not the body (a description or note
// that says TASK-12 is history and stays), not `updated_date`, not any key this code does not know.
// The old prefix is kept in `prefix_aliases` in config.yml (an extra key Backlog.md does not read and
// so leaves alone) and every place that looks a card up by id accepts an id under an alias (see
// canonicalId in board-model.ts), so a bot that still says TASK-12 reaches HELP-12.
//
// The feed (lib/bot/board-feed.ts): its lines are history and keep the ids they were written with; a
// card's lines are found under every prefix it has had (loadFeed). Its index (what each card looked like at the last compare)
// is rewritten to the new ids in the same turn, so the next compare finds no difference and logs nothing.
//
// Order of writing: the plan is made first and nothing is written if any part of it cannot be done; then the config
// (new prefix, old one as an alias, so a half-finished rename still resolves every id), then the cards one by one (each
// re-read first: a card that changed since the plan was made stops the rename), then the feed index. Running the same
// command again finishes a rename that was stopped.

import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { prefixProblem, splitId } from './board-model.ts'
import { boardDir, prefixClash } from './board-spaces.ts'
import { renameIndexIds } from './board-feed.ts'
import { BoardError, prefixesIn, DEFAULT_CONFIG, parseDoc, parseTask, readConfig, readConfigFile, boardTurn, writeDoc } from './board.ts'

const CARD_FOLDERS = ['tasks', 'completed', 'archive/tasks'] as const
const IDEA_FOLDERS = ['drafts', 'archive/drafts'] as const
const MAX_FILES = 5000
const MAX_FILE_BYTES = 256 * 1024
/** Keys whose values are card ids. */
const ID_KEYS = new Set(['id', 'parent_task_id', 'dependencies', 'references', 'subtasks'])
const FILE_NAME = /^([A-Za-z][A-Za-z0-9_]*)-(\d+(?:\.\d+)*)((?: - .*)?\.md)$/

export interface PrefixMove {
  folder: string
  file: string
  /** The new file name; the same as `file` for a card that only had ids inside it changed. */
  newFile: string
  /** The card's id before and after, when it changes. */
  idFrom?: string
  idTo?: string
}

export interface PrefixPlan {
  from: string
  to: string
  /** Cards whose id or file name changes, in folder and name order. */
  renamed: PrefixMove[]
  /** How many of those lie in each folder. */
  perFolder: Record<string, number>
  /** Other files (cards that keep their id, ideas) in which a renamed id is named and rewritten. */
  edited: number
  /** The prefixes the old ones stay as, lower case. */
  aliases: string[]
}

export interface PrefixResult extends PrefixPlan {
  /** false: the board has this prefix already and no card carries an earlier one. */
  changed: boolean
  dryRun: boolean
}

interface Entry { folder: string; file: string; raw: string; next: string; newFile: string; renames: boolean }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The new prefix in the case the old one was written in. */
const likeOld = (old: string, to: string) => (old === old.toLowerCase() ? to.toLowerCase() : to.toUpperCase())

/** The file with every id under an old prefix, in the keys that hold card ids, written under `to` (in the case it had); null when none. */
function rewriteIds(raw: string, olds: string[], to: string): string | null {
  const d = parseDoc(raw)
  if (!d || !olds.length) return null
  const re = new RegExp(`(?<![A-Za-z0-9_./:-])(${olds.map(escapeRe).join('|')})-(\\d+(?:\\.\\d+)*)(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'gi')
  let changed = false
  for (const e of d.entries) {
    if (!ID_KEYS.has(e.key)) continue
    e.lines = e.lines.map(line => line.replace(re, (_m, p: string, n: string) => { changed = true; return `${likeOld(p, to)}-${n}` }))
  }
  return changed ? writeDoc(d) : null
}

async function folderFiles(botDir: string, folder: string): Promise<{ file: string; raw: string }[]> {
  const dir = join(boardDir(botDir), folder)
  const names = (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md') && !n.startsWith('.')).sort().slice(0, MAX_FILES)
  const out: { file: string; raw: string }[] = []
  for (const file of names) {
    const st = await stat(join(dir, file)).catch(() => null)
    if (!st?.isFile() || st.size > MAX_FILE_BYTES) continue
    out.push({ file, raw: await readFile(join(dir, file), 'utf8').catch(() => '') })
  }
  return out
}

/** config.yml with the new prefix and aliases, every other line as it was; a board with no config gets the default one. */
function configWith(text: string | null, prefix: string, aliases: string[]): string {
  const cfg = readConfig(text)
  if (text === null) return DEFAULT_CONFIG({ ...cfg, prefix, aliases })
  const d = parseDoc(`---\n${text.replace(/\r\n/g, '\n').replace(/\n*$/, '\n')}---\n`)!
  const put = (key: string, line: string | null) => {
    const at = d.entries.findIndex(e => e.key === key)
    if (line === null) { if (at >= 0) d.entries.splice(at, 1) } else if (at >= 0) d.entries[at]!.lines = [line]; else d.entries.push({ key, lines: [line] })
  }
  put('task_prefix', `task_prefix: "${prefix.toLowerCase()}"`)
  put('prefix_aliases', aliases.length ? `prefix_aliases: [${aliases.map(a => `"${a}"`).join(', ')}]` : null)
  return writeDoc(d).slice(4, -4)
}

/**
 * Rename the prefix of a board to `want` (`HELP`; lower case is accepted). With `dryRun` only the plan is made.
 * Refuses, writing nothing, when `want` is not a valid prefix, or when two cards would get one id or a new file name is taken.
 */
export function renameBoardPrefix(botDir: string, want: string, o: { dryRun?: boolean; /** Called once the plan is made, before anything is written; a test changes a file here. */ afterPlan?: () => Promise<void>; lockWaitMs?: number } = {}): Promise<PrefixResult> {
  return boardTurn(botDir, async () => {
    const bad = prefixProblem(want)
    if (bad) throw new BoardError(bad)
    const to = want.toUpperCase()
    const clash = prefixClash(to, botDir, prefixesIn)
    if (clash) throw new BoardError(clash, 409)
    if (!(await stat(boardDir(botDir)).catch(() => null))) throw new BoardError('this agent has no board yet (no backlog/ folder)', 404)
    const configText = await readConfigFile(botDir)
    const cfg = readConfig(configText)
    // Every prefix the board's cards may carry now, except the one it is going to.
    const olds = [...new Set([cfg.prefix, ...cfg.aliases].map(p => p.toLowerCase()))].filter(p => p !== to.toLowerCase())
    const aliases = olds
    const entries: Entry[] = []
    for (const folder of [...CARD_FOLDERS, ...IDEA_FOLDERS]) {
      for (const f of await folderFiles(botDir, folder)) {
        const isCard = (CARD_FOLDERS as readonly string[]).includes(folder)
        const next = rewriteIds(f.raw, olds, to) ?? f.raw
        const m = isCard ? FILE_NAME.exec(f.file) : null
        const newFile = m && olds.includes(m[1]!.toLowerCase()) ? `${to.toLowerCase()}-${m[2]}${m[3]}` : f.file
        entries.push({ folder, file: f.file, raw: f.raw, next, newFile, renames: isCard && (next !== f.raw || newFile !== f.file) })
      }
    }
    const touched = entries.filter(e => e.next !== e.raw || e.newFile !== e.file)
    const renamed: PrefixMove[] = entries.filter(e => e.renames).map(e => {
      const was = splitId(parseTask(e.raw)?.id ?? '')
      const now = splitId(parseTask(e.next)?.id ?? '')
      return { folder: e.folder, file: e.file, newFile: e.newFile, ...(was && now && was.prefix !== now.prefix ? { idFrom: `${was.prefix}-${was.num}`, idTo: `${now.prefix}-${now.num}` } : {}) }
    })
    const perFolder: Record<string, number> = {}
    for (const r of renamed) perFolder[r.folder] = (perFolder[r.folder] ?? 0) + 1
    const plan: PrefixPlan = { from: cfg.prefix.toUpperCase(), to, renamed, perFolder, edited: touched.filter(e => !e.renames).length, aliases }
    const unchanged = cfg.prefix.toLowerCase() === to.toLowerCase() && !touched.length

    // Refuse before writing anything.
    const targets = new Map<string, string>()
    for (const e of entries.filter(x => x.newFile !== x.file)) {
      const key = `${e.folder}/${e.newFile.toLowerCase()}`
      if (targets.has(key)) throw new BoardError(`${e.file} and ${targets.get(key)} would both become ${e.newFile}; nothing was changed`)
      targets.set(key, e.file)
      if (entries.some(x => x.folder === e.folder && x.file.toLowerCase() === e.newFile.toLowerCase())) throw new BoardError(`${e.folder}/${e.newFile} already exists; nothing was changed`)
    }
    const ids = new Map<string, string>()
    for (const e of entries.filter(x => (CARD_FOLDERS as readonly string[]).includes(x.folder))) {
      const id = parseTask(e.next)?.id.toLowerCase()
      if (!id) continue
      if (ids.has(id)) throw new BoardError(`two cards would both be ${id.toUpperCase()} (${ids.get(id)} and ${e.file}); nothing was changed`)
      ids.set(id, e.file)
    }

    const result: PrefixResult = { ...plan, changed: !unchanged, dryRun: !!o.dryRun }
    if (unchanged || o.dryRun) return result
    await o.afterPlan?.()

    const confName = (await stat(join(boardDir(botDir), 'config.yml')).catch(() => null)) || !(await stat(join(boardDir(botDir), 'config.yaml')).catch(() => null)) ? 'config.yml' : 'config.yaml'
    await writeFileAtomic(join(boardDir(botDir), confName), configWith(configText, to, aliases))
    for (const e of touched) {
      const from = join(boardDir(botDir), e.folder, e.file)
      if ((await readFile(from, 'utf8').catch(() => null)) !== e.raw) throw new BoardError(`${e.folder}/${e.file} changed while the prefix was being renamed; run the command again to finish`, 409)
      await writeFileAtomic(join(boardDir(botDir), e.folder, e.newFile), e.next)
      if (e.newFile !== e.file) await rm(from, { force: true })
    }
    const map = (id: string) => {
      const s = splitId(id)
      return s && olds.includes(s.prefix.toLowerCase()) ? `${likeOld(s.prefix, to)}-${s.num}` : id
    }
    await renameIndexIds(botDir, map)
    return result
  }, { waitMs: o.lockWaitMs })
}
