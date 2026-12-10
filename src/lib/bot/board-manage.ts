// Managing the install's boards (spaces): list them, make a new one, and say which one a bot works on.
// The CLI (`seeyourai boards list|new|use`), the dashboard routes (commands/boards-routes.ts) and the New bot
// page all call these, so there is one way to do each. Nothing here deletes a board or a card; `use` only
// changes where a bot looks, and the board it leaves keeps every card.

import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { boardCounts, defaultPrefix, isDone, prefixProblem, type BoardCounts } from './board-model.ts'
import { BoardError, DEFAULT_CONFIG, DEFAULT_STATUSES, parseTask, prefixesIn, readConfig, serial } from './board.ts'
import { BOT_SPACES_FILE, boardDir, DEFAULT_SPACE, getBoardsRoot, isBoardFolder, listSpaces, prefixClash, readBotSpaces, SPACE_RE } from './board-spaces.ts'
import type { BotDirRef } from './board-all.ts'

export interface SpaceInfo extends BoardCounts {
  space: string
  /** Its card prefix, upper case. */
  prefix: string
  /** Cards not done, done, and ideas (drafts). */
  open: number
  done: number
  ideas: number
  /** The bots that work on it. */
  bots: string[]
  /** False for the shared default space before anyone has used it: it is made on first use. */
  exists: boolean
}

/** A bot still on its own old backlog/ folder, shown as a board of its own. */
export interface OldBoard extends BoardCounts { bot: string; prefix: string }

export interface BoardsList {
  spaces: SpaceInfo[]
  /** The same bots as `unmoved`, each with its prefix and counts. */
  old: OldBoard[]
  /** Bots still on their own old backlog/ folder (not moved into a space yet). */
  unmoved: string[]
}

const rootOrThrow = (): string => {
  const r = getBoardsRoot()
  if (!r) throw new BoardError('this install has no boards folder yet', 404)
  return r
}

async function mdFiles(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md') && !n.startsWith('.'))
}

async function countSpace(dir: string): Promise<{ prefix: string; open: number; done: number; ideas: number } & BoardCounts> {
  const cfgText = await readFile(join(dir, 'config.yml'), 'utf8').catch(() => readFile(join(dir, 'config.yaml'), 'utf8').catch(() => null))
  const cfg = readConfig(cfgText)
  let open = 0
  let done = 0
  const tasks: NonNullable<ReturnType<typeof parseTask>>[] = []
  for (const f of await mdFiles(join(dir, 'tasks'))) {
    const t = parseTask(await readFile(join(dir, 'tasks', f), 'utf8').catch(() => ''))
    if (!t) continue
    tasks.push(t)
    if (isDone(t.status, cfg.statuses)) done++
    else open++
  }
  done += (await mdFiles(join(dir, 'completed'))).length
  return { ...boardCounts(tasks, cfg.statuses), prefix: cfg.prefix.toUpperCase(), open, done, ideas: (await mdFiles(join(dir, 'drafts'))).length }
}

/** Every space with its prefix, card counts and the bots that work on it, the shared default space always first. */
export async function listBoards(refs: readonly BotDirRef[]): Promise<BoardsList> {
  const root = rootOrThrow()
  const found = await listSpaces()
  const names = [DEFAULT_SPACE, ...found.map(s => s.space).filter(s => s !== DEFAULT_SPACE)]
  const unmoved: string[] = []
  const old: OldBoard[] = []
  const on = new Map<string, string[]>()
  for (const r of refs) {
    const dir = boardDir(r.dir)
    if (!dir.startsWith(root)) {
      unmoved.push(r.name)
      const c = await countSpace(dir)
      old.push({ bot: r.name, prefix: c.prefix, todo: c.todo, doing: c.doing, needsYou: c.needsYou })
      continue
    }
    const space = dir.slice(root.length + 1)
    on.set(space, [...(on.get(space) ?? []), r.name])
  }
  const spaces: SpaceInfo[] = []
  for (const space of names) {
    const dir = join(root, space)
    const exists = isBoardFolder(dir)
    spaces.push({ space, ...(exists ? await countSpace(dir) : { prefix: 'TASK', open: 0, done: 0, ideas: 0, todo: 0, doing: 0, needsYou: 0 }), bots: on.get(space) ?? [], exists })
  }
  return { spaces, old, unmoved }
}

/** The first prefix for `name` that no other board uses: its default one, then the same with a number. */
function freePrefix(name: string): string {
  const base = defaultPrefix(name).toUpperCase()
  for (let i = 1; i < 100; i++) {
    const c = i === 1 ? base : `${base.replace(/\d+$/, '').slice(0, 8 - String(i).length)}${i}`
    if (!prefixProblem(c) && !takenBy(c)) return c
  }
  throw new BoardError('could not find a free prefix; give one with --prefix')
}

/** Why `prefix` is taken, or null. TASK belongs to the shared default space even before that folder exists. */
function takenBy(prefix: string): string | null {
  if (prefix.toLowerCase() === 'task' && !isBoardFolder(join(rootOrThrow(), DEFAULT_SPACE))) return `the prefix ${prefix.toUpperCase()} is kept for the shared default board`
  return prefixClash(prefix, null, prefixesIn)
}

/**
 * Make a new space: a Backlog.md project (config.yml, tasks/, drafts/) in <boards root>/<name>/. The prefix is
 * `prefix` or one made from the name; either way no other board uses it. Refuses an existing name (any case).
 * Built beside the final folder and renamed into place, so a stopped run leaves nothing half-made.
 */
export function newSpace(name: string, prefix?: string): Promise<{ space: string; prefix: string; dir: string }> {
  return serial('boards-spaces', async () => {
    const root = rootOrThrow()
    if (!SPACE_RE.test(name)) throw new BoardError('a board name is letters, digits, dots, dashes and underscores, up to 40, starting with a letter or digit')
    await mkdir(root, { recursive: true })
    const have = (await readdir(root).catch(() => [] as string[])).find(e => e.toLowerCase() === name.toLowerCase())
    if (have) throw new BoardError(`there is already a board called "${have}"`, 409)
    let want: string
    if (prefix) {
      const bad = prefixProblem(prefix)
      if (bad) throw new BoardError(bad)
      const clash = takenBy(prefix)
      if (clash) throw new BoardError(clash, 409)
      want = prefix.toUpperCase()
    } else want = freePrefix(name)
    const dir = join(root, name)
    const tmp = join(root, `.new-${name}`)
    try {
      await rm(tmp, { recursive: true, force: true })
      await mkdir(join(tmp, 'tasks'), { recursive: true })
      await mkdir(join(tmp, 'drafts'), { recursive: true })
      await writeFileAtomic(join(tmp, 'config.yml'), DEFAULT_CONFIG({ statuses: DEFAULT_STATUSES, defaultStatus: DEFAULT_STATUSES[0]!, prefix: want, aliases: [] }))
      await rename(tmp, dir)
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
      throw e
    }
    return { space: name, prefix: want, dir }
  })
}

/**
 * Make `bot` work on `space` (a name, or `default`), by writing it into bot-spaces.json in the boards folder. Nothing is
 * moved or deleted: the cards of the board it leaves stay there, and the choice can be changed back.
 */
export function useSpace(bot: string, space: string, bots: readonly string[]): Promise<{ bot: string; space: string }> {
  return serial('boards-spaces', async () => {
    const root = rootOrThrow()
    if (!bots.includes(bot)) throw new BoardError(`unknown agent: ${bot}`, 404)
    const known = space === DEFAULT_SPACE ? DEFAULT_SPACE : (await listSpaces()).find(s => s.space === space)?.space
    if (!known) throw new BoardError(`there is no board called "${space}"; make it first (seeyourai boards new ${space})`, 404)
    await mkdir(root, { recursive: true })
    const next = { ...readBotSpaces(root), [bot]: known }
    await writeFileAtomic(join(root, BOT_SPACES_FILE), `${JSON.stringify({ bots: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))) }, null, 2)}\n`)
    return { bot, space: known }
  })
}
