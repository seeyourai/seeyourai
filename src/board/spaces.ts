// Boards belong to the install, grouped into spaces: <brain root>/boards/<space>/ is a complete
// Backlog.md project (config.yml, tasks/, drafts/), the same shape a bot's own backlog/ has.
//
// Which folder is a bot's board (boardDir), in this order, so nothing already written is ever hidden:
//   0. the space the owner chose for it (`seeyourai boards use <bot> <space>`, kept in <boards root>/bot-spaces.json,
//      a plain {"bots": {"<bot>": "<space>"}} file that lives with the boards, so it travels with them);
//   1. its own space, <boards root>/<bot id>/, once `seeyourai boards move` has copied it there;
//   2. its old per-bot backlog/ folder, for a bot not moved yet;
//   3. a bot with no board at all joins the install's default space, <boards root>/default/ (prefix TASK),
//      but only on an install that has a boards folder (boards move / a fresh daemon made it).
// Without a boards root (an older setup, a test) only 2 applies: exactly the old behaviour.
//
// The brain root is brain/brain-root.ts. It can be an existing git repo: every agent's sync commits it (brain/sync.ts).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { brainRoot } from '../brain/brain-root.ts'
import { byPosition, isHuman, prefixProblem, type Board, type BoardTask } from '../lib/core/board-model.ts'

export const BOARD_FOLDER = 'backlog'
/** The space a bot with no board of its own works in. */
export const DEFAULT_SPACE = 'default'

export const boardsRootOf = (home: string, env?: Record<string, string | undefined>) => join(brainRoot(home, env), 'boards')

let root: string | null = null
/** The install's boards folder for this process (the daemon and the CLI set it from their home); null: none. */
export function setBoardsRoot(r: string | null): void { root = r }
export const getBoardsRoot = () => root

const names = new Map<string, string>()
/** The roster tells the library which bot a folder is, so a bot whose folder is not named after it still finds its space. */
export function noteBot(dir: string, name: string): void { names.set(dir, name) }
/** Forget every bot the roster named (tests: one test's roster must not decide another's prefix clashes). */
export function forgetBots(): void { names.clear() }
const botIdOf = (botDir: string) => names.get(botDir) ?? basename(botDir)

/** A folder that holds a board: a config or a tasks folder. */
export const isBoardFolder = (dir: string) => existsSync(join(dir, 'config.yml')) || existsSync(join(dir, 'config.yaml')) || existsSync(join(dir, 'tasks'))

/** True when the install keeps its boards in spaces (the boards folder is there). */
export const spacesActive = () => root !== null && existsSync(root)

/** The file in the boards folder that says which space a bot works in. */
export const BOT_SPACES_FILE = 'bot-spaces.json'
/** What a space may be called: it is a folder name, so no slashes, no dots first. */
export const SPACE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/

/** The spaces the owner chose, by bot name; empty when none or when the file is unreadable. */
export function readBotSpaces(boardsRoot: string): Record<string, string> {
  try {
    const bots = (JSON.parse(readFileSync(join(boardsRoot, BOT_SPACES_FILE), 'utf8')) as { bots?: unknown }).bots
    const out: Record<string, string> = {}
    if (bots && typeof bots === 'object') for (const [k, v] of Object.entries(bots)) if (typeof v === 'string' && SPACE_RE.test(v)) out[k] = v
    return out
  } catch { return {} }
}

/** The folder of a bot's board (see the top of this file). */
export function boardDir(botDir: string): string {
  const old = join(botDir, BOARD_FOLDER)
  if (!root || !existsSync(root)) return old
  const chosen = readBotSpaces(root)[botIdOf(botDir)]
  if (chosen === DEFAULT_SPACE || (chosen && isBoardFolder(join(root, chosen)))) return join(root, chosen)
  const own = join(root, botIdOf(botDir))
  if (isBoardFolder(own)) return own
  if (existsSync(old)) return old
  return join(root, DEFAULT_SPACE)
}

/** True when the bot works in the shared default space (it has no board of its own). */
export const inDefaultSpace = (botDir: string) => !!root && boardDir(botDir) === join(root, DEFAULT_SPACE)

/** The spaces in the boards folder: name and folder. */
export async function listSpaces(): Promise<{ space: string; dir: string }[]> {
  if (!root) return []
  const out: { space: string; dir: string }[] = []
  for (const e of (await readdir(root, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory() && !e.name.startsWith('.') && isBoardFolder(join(root, e.name))) out.push({ space: e.name, dir: join(root, e.name) })
  }
  return out
}

/** Every other board folder on the install: the spaces, and the folder of each bot the roster has told us of. */
export function otherBoardDirs(botDir: string | null): string[] {
  const own = botDir === null ? null : boardDir(botDir)
  const all = new Set<string>()
  if (root) for (const e of safeList(root)) { const d = join(root, e); if (isBoardFolder(d)) all.add(d) }
  for (const d of names.keys()) { const b = boardDir(d); if (isBoardFolder(b)) all.add(b) }
  if (own) all.delete(own)
  return [...all]
}

/**
 * The reason `prefix` cannot be used by the board at `ownDir`, with a free prefix to use instead; null when it is free.
 * `prefixesOf` reads a board folder's prefix and its earlier ones (lower case).
 */
export function prefixClash(prefix: string, botDir: string | null, prefixesOf: (dir: string) => string[]): string | null {
  const want = prefix.toLowerCase()
  const used = new Map<string, string>()
  for (const d of otherBoardDirs(botDir)) for (const p of prefixesOf(d)) if (!used.has(p)) used.set(p, d)
  const at = used.get(want)
  if (!at) return null
  const label = basename(at)
  const base = prefix.toUpperCase().replace(/\d+$/, '')
  let suggest = ''
  for (let i = 2; i < 100 && !suggest; i++) {
    const c = `${base.slice(0, 8 - String(i).length)}${i}`
    if (!used.has(c.toLowerCase()) && !prefixProblem(c)) suggest = c
  }
  return `the prefix ${prefix.toUpperCase()} is already used by the board "${label}"; every board on this install needs its own${suggest ? ` (try ${suggest})` : ''}`
}

/** An agent by name and folder: what the board's lists are made from. */
export interface BotDirRef { name: string; dir: string }

export interface SpaceBoard { /** The bot whose own space this is; null for the shared default space. */ owner: string | null; board: Board }

const botOf = (a: string) => a.replace(/^@/, '').toLowerCase()

/**
 * What `bot` is working on, across every space: the cards of its own space that are not assigned to
 * another bot, and the cards of any other space assigned to it (`@bot`). The own space's statuses
 * and prefix are kept, so the result reads like the bot's board did.
 */
export function boardFor(bot: string, spaces: SpaceBoard[], known: Set<string>): Board {
  const me = bot.toLowerCase()
  const own = spaces.find(s => s.owner === bot)
  const base = own?.board ?? spaces.find(s => s.owner === null)?.board ?? spaces[0]?.board
  const mine = (t: BoardTask) => t.assignee.some(a => !isHuman(a) && botOf(a) === me)
  const theirs = (t: BoardTask) => t.assignee.some(a => !isHuman(a) && botOf(a) !== me && known.has(botOf(a))) && !mine(t)
  const tasks = [
    ...(own?.board.tasks ?? []).filter(t => !theirs(t)),
    ...spaces.filter(s => s !== own).flatMap(s => s.board.tasks.filter(mine)),
  ]
  const empty: Board = { exists: false, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [], ideas: [], prefix: 'TASK', prefixAliases: [] }
  return { ...(base ?? empty), tasks: tasks.sort(byPosition) }
}

function safeList(dir: string): string[] { try { return readdirSync(dir) } catch { return [] } }
