// Moving an agent's folder from `<brain>/bots/<id>` to `<brain>/agents/<id>`.
//
// Only a folder that is exactly `<brain>/bots/<an agent ID>` is ever moved; a folder the owner chose
// (`--dir`) is never touched. Nothing is copied or deleted. The agent is DOWN when this runs, and it
// does these steps, each safe to run again, so a stop at any point is finished by the next run:
//   1. rename the folder (one step, same disk) and leave a link `bots/<id> -> agents/<id>` for anything
//      outside that still names the old path;
//   2. move Claude Code's session folder (~/.claude/projects/<the real path, escaped>) to the new name,
//      so the agent keeps its resume history and auto-memory. Claude Code names it after the REAL
//      path; if the new name already exists both are left as they are;
//   3. in a brain that is one git repo: take the old paths out of the index, keep the link out of git
//      (.git/info/exclude), and commit the move once, so no deletion hangs behind the link (it would
//      stop `git rebase --autostash` for every agent in that repo);
//   4. last, point BOT_DIR in the declaration at `agents/<id>`. Until then the agent is still "to move".
//
// A running agent is not touched. The watchdog moves it before its next launch, while it is down
// (moveAtLaunch). To undo one by hand: stop it, set BOT_DIR back to `bots/<id>`, `rm <brain>/bots/<id>`,
// `mv <brain>/agents/<id> <brain>/bots/<id>`, and move its session folder back.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { appendFile, lstat, mkdir, readFile, realpath, rename, symlink, unlink } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { agentsDirOf, brainRoot, legacyBotsDirOf } from '../core/brain-root.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { expandTilde } from '../core/paths.ts'
import { escapeCwd, projectsRoot as defaultProjectsRoot } from '../claude/transcript.ts'
import { botBusy, BotBusyError, withBotLock } from './bot-lock.ts'
import { setLiveEnvLine, parseEnvFile } from './env-file.ts'
import { botsDirOf, readDeclared, sessionOf } from './bot-roster.ts'
import { execCapture } from '../system/proc.ts'
import { withRepoLock } from '../system/repo-lock.ts'
import { hasSession as tmuxHasSession } from '../system/tmux.ts'

/** The folder names this moves: an agent ID, either prefix. Kept here so it does not depend on how IDs are minted. */
export const AGENT_FOLDER_RE = /^(?:agent|bot)_[0-9a-f]{32}$/

export type MoveStatus =
  | 'moved' // moved now
  | 'repaired' // finished a move that had stopped half way
  | 'done' // nothing to do: already moved
  | 'custom' // not under <brain>/bots/<id>: never touched
  | 'running' // left for its next launch
  | 'conflict' // both folders exist, or the old name is something else: left alone, owner decides
  | 'failed'

export interface MoveResult { status: MoveStatus; id?: string; line: string }

const kind = async (p: string): Promise<'dir' | 'link' | 'other' | null> => {
  try {
    const s = await lstat(p)
    return s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : 'other'
  } catch { return null }
}
const real = (p: string): Promise<string | null> => realpath(p).then(r => r, () => null)
const realSync = (p: string): string | null => { try { return realpathSync(p) } catch { return null } }
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Which agent folder this is: its ID when `dir` is exactly `<brain>/bots/<id>` (judged on real paths, so a
 * brain that is itself a link works), else null. `dir` itself may be gone (a stop half way) or already a link.
 */
export function legacyAgentId(brain: string, dir: string): string | null {
  const id = basename(dir)
  if (!AGENT_FOLDER_RE.test(id)) return null
  const parent = realSync(dirname(resolve(dir)))
  const bots = realSync(legacyBotsDirOf(brain))
  return parent && bots && parent === bots ? id : null
}

/** A stop between the rename and the link leaves `bots/<id>` missing: make the link, before anything makes an empty folder there. */
export function repairLegacyLink(dir: string): boolean {
  try {
    const id = basename(dir)
    const bots = dirname(resolve(dir))
    if (!AGENT_FOLDER_RE.test(id) || basename(bots) !== 'bots') return false
    if (realpathSync(bots) !== realpathSync(legacyBotsDirOf(dirname(bots)))) return false // only the brain's own bots/
    const nu = join(dirname(bots), 'agents', id)
    if (existsSync(dir) || lstatSync(dir, { throwIfNoEntry: false }) || !lstatSync(nu, { throwIfNoEntry: false })?.isDirectory()) return false
    symlinkSync(relative(realpathSync(bots), realpathSync(nu)), dir)
    return true
  } catch { return false }
}

/** The agents whose declaration still names `<brain>/bots/<id>`: they are waiting to move. */
export function pendingAgentMoves(home: string, brain: string = brainRoot(home)): string[] {
  const dir = botsDirOf(home)
  let files: string[] = []
  try { files = readdirSync(dir).filter(f => f.endsWith('.env')).sort() } catch { return [] }
  const out: string[] = []
  for (const f of files) {
    try {
      const d = parseEnvFile(readFileSync(join(dir, f), 'utf8')).BOT_DIR
      if (d && legacyAgentId(brain, resolve(expandTilde(d)))) out.push(f.slice(0, -4))
    } catch { /* unreadable: not ours to judge */ }
  }
  return out
}

// --- step 1: the folder -------------------------------------------------------------

async function moveFolder(brain: string, id: string, dry: boolean): Promise<{ status: MoveStatus; line: string }> {
  const oldP = join(legacyBotsDirOf(brain), id)
  const newP = join(agentsDirOf(brain), id)
  const [was, now] = [await kind(oldP), await kind(newP)]
  const say = (status: MoveStatus, line: string) => ({ status, line })
  if (was === 'link') {
    // Done only when the link leads to the new folder (compared on real paths: either may sit behind a link).
    const [a, b] = [await real(oldP), await real(newP)]
    if (a && a === b && now === 'dir') return say('done', 'folder already in agents/')
    return say('conflict', `bots/${id} is a link that does not lead to agents/${id}; left alone`)
  }
  const makeLink = async (): Promise<boolean> => {
    // From the real folder that holds the link, so a bots/ that is itself a link does not leave it dangling.
    const target = relative((await real(legacyBotsDirOf(brain)))!, (await real(newP))!)
    await symlink(target, oldP)
    const [a, b] = [await real(oldP), await real(newP)]
    if (a && a === b) return true
    await unlink(oldP).catch(() => {})
    return false
  }
  if (was === null && now === 'dir') {
    if (dry) return say('repaired', `would make the link bots/${id} -> agents/${id}`)
    if (await makeLink()) return say('repaired', `linked bots/${id} to agents/${id}`)
    return say('failed', `bots/${id} could not be linked to agents/${id}; check both`)
  }
  if (was === null) return say('custom', `no folder at bots/${id}; nothing to move`)
  if (was !== 'dir') return say('conflict', `bots/${id} is not a folder; left alone`)
  if (now !== null) return say('conflict', `both bots/${id} and agents/${id} exist; left alone (nothing was merged or deleted)`)
  if (dry) return say('moved', `would move bots/${id} to agents/${id} and leave a link`)
  await mkdir(agentsDirOf(brain), { recursive: true })
  await rename(oldP, newP) // one step, same disk; a different disk fails here with nothing changed
  try {
    if (await makeLink()) return say('moved', `moved to agents/${id}; bots/${id} is a link to it`)
  } catch { /* fall to the roll back */ }
  await rename(newP, oldP).catch(() => {}) // put it back: a folder with no old name is the worse state
  return say('failed', `bots/${id} could not be linked; it stays where it was`)
}

// --- step 2: Claude Code's session folder -------------------------------------------

async function moveSessions(brain: string, id: string, root: string, dry: boolean): Promise<string | null> {
  const rb = (await real(brain)) ?? brain
  const to = join(root, escapeCwd((await real(join(agentsDirOf(brain), id))) ?? join(rb, 'agents', id)))
  const olds = [...new Set([join(rb, 'bots', id), join(brain, 'bots', id)].map(escapeCwd))].map(k => join(root, k))
  const from = olds.find(p => existsSync(p))
  if (!from) return null
  if (existsSync(to)) return `its sessions are in two places (${basename(from)} and ${basename(to)}); both left as they are`
  if (dry) return 'would move its Claude Code sessions to the new name'
  try { await rename(from, to) } catch (e) { throw new Error(`its Claude Code sessions could not be moved (${msg(e)}); the rest was not done`) }
  return 'moved its Claude Code sessions to the new name'
}

// --- step 3: git --------------------------------------------------------------------

const git = (root: string, args: string[], stdin?: string) => execCapture(['git', '-C', root, '-c', 'core.fsmonitor=false', ...args], stdin === undefined ? undefined : { stdin })

async function moveInGit(brain: string, id: string, dry: boolean): Promise<string | null> {
  const rb = (await real(brain)) ?? brain
  return recordMoveInGit(join(rb, 'bots', id), join(rb, 'agents', id), dry, { old: `bots/${id}`, commit: `Move ${id} to agents/` })
}

/**
 * Records in git that the folder at `oldPath` (by now a link) moved to `newPath`, as moveInGit says. Both are
 * paths under the real brain (its links resolved), so they are named relative to the repository's real top. Shared by the Host's move (lib/bot/host-folder.ts). `what.old` names the old folder in messages.
 */
export async function recordMoveInGit(oldPath: string, newPath: string, dry: boolean, what: { old: string; commit: string }): Promise<string | null> {
  const newReal = await real(newPath)
  if (!newReal) return null
  const top = await git(newReal, ['rev-parse', '--show-toplevel'])
  const root = top.code === 0 ? await real(top.stdout) : null
  if (!root || root === newReal) return null // not a repo, or the agent's own repo (it moved with its folder)
  const oldRel = relative(root, oldPath)
  const newRel = relative(root, newPath)
  if (oldRel.startsWith('..') || newRel.startsWith('..')) return null
  const excludeFile = resolve(root, (await git(root, ['rev-parse', '--git-path', 'info/exclude'])).stdout)
  const inIndex = async (rel: string) => (await git(root, ['ls-files', '-s', '-z', '--', `:(top,literal)${rel}`])).stdout.split('\0').filter(Boolean)
  const parse = (l: string) => { const m = /^(\d+) (\w+) (\d+)\t([\s\S]*)$/.exec(l); return m ? { mode: m[1]!, sha: m[2]!, stage: m[3]!, path: m[4]! } : null }
  let entries = (await inIndex(oldRel)).map(parse).filter(e => !!e)
  let fromHead = false
  if (!entries.length && !(await inIndex(newRel)).length) {
    // The old paths are gone from the index and the new ones were never added (an older run of this, stopped between
    // two steps): the commit still has them, so move them from there.
    const t = await git(root, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', oldRel])
    entries = t.code === 0 ? t.stdout.split('\0').filter(Boolean).map(l => { const m = /^(\d+) \w+ (\w+)\t([\s\S]*)$/.exec(l); return m ? { mode: m[1]!, sha: m[2]!, stage: '0', path: m[3]! } : null }).filter(e => !!e) : []
    fromHead = entries.length > 0
  }
  if (entries.some(e => e && e.stage !== '0')) throw new Error(`git has an unresolved conflict under ${what.old}; resolve it first, nothing was changed in git`)
  const excluded = (await readFile(excludeFile, 'utf8').catch(() => '')).split('\n').includes(`/${oldRel}`)
  if (!entries.length && excluded) return null
  if (dry) return 'would record the move in git'
  if (!excluded) {
    await mkdir(dirname(excludeFile), { recursive: true })
    const cur = await readFile(excludeFile, 'utf8').catch(() => '')
    await appendFile(excludeFile, `${cur && !cur.endsWith('\n') ? '\n' : ''}/${oldRel}\n`) // the link is never committed
  }
  if (!entries.length) return 'kept the link out of git'
  // Other people's staged work (anything outside these two folders) is not ours to commit.
  const staged = (await git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z'])).stdout.split('\0').filter(Boolean)
  const quiet = staged.every(p => p.startsWith(`${oldRel}/`) || p.startsWith(`${newRel}/`))
  // The index write moves entries from the old path to the new one and reads no file, so a file deleted from the
  // working tree before the move moves too (its deletion stays an unstaged change) and no working-tree edit is swept in.
  const zero = '0'.repeat(40)
  type Ent = { mode: string; sha: string; stage: string; path: string }
  const ents = entries as Ent[]
  const to = (path: string) => `${newRel}${path.slice(oldRel.length)}`
  const out = (e: Ent) => `0 ${zero} 0\t${e.path}`
  const put = (e: Ent) => `${e.mode} ${e.sha} 0\t${to(e.path)}`
  const write = async (lines: string[]) => {
    if (!lines.length) return
    const w = await git(root, ['update-index', '-z', '--index-info'], lines.join('\0') + '\0')
    if (w.code !== 0) throw new Error(`git could not record the move: ${w.stderr}`)
  }
  if (!quiet) {
    await write(ents.flatMap(e => [out(e), put(e)]))
    return 'staged the move in git (other staged changes were there, so it is not committed yet)'
  }
  // The commit holds only what the last commit already had. Anything staged by hand under the old folder (a new
  // file, a changed blob) gets its entry at the new path afterwards, still staged, so the next sync sees it.
  const head = new Map<string, { mode: string; sha: string }>()
  const lt = await git(root, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', oldRel])
  if (lt.code === 0) for (const l of lt.stdout.split('\0').filter(Boolean)) { const m = /^(\d+) \w+ (\w+)\t([\s\S]*)$/.exec(l); if (m) head.set(m[3]!, { mode: m[1]!, sha: m[2]! }) }
  const inHead = (e: Ent) => head.has(e.path)
  await write(ents.flatMap(e => inHead(e) ? [out(e), put({ ...e, ...head.get(e.path)! })] : [out(e)]))
  const c = await git(root, ['commit', '-q', '-m', what.commit])
  if (c.code !== 0) throw new Error(`git could not commit the move: ${c.stderr}`)
  await write(ents.filter(e => !inHead(e) || head.get(e.path)!.sha !== e.sha || head.get(e.path)!.mode !== e.mode).map(put))
  return fromHead ? 'committed the move in git (from the last commit)' : 'committed the move in git'
}

// --- the whole move -----------------------------------------------------------------

export interface MoveOpts {
  home: string
  brain: string
  id: string
  /** The declaration file whose BOT_DIR is pointed at the new folder (last step); none = leave it. */
  envPath?: string
  /** Where Claude Code keeps its per-folder sessions (default ~/.claude/projects). */
  projectsRoot?: string
  dry?: boolean
}

/** The move for an agent that is not running. Never throws; says what it did. A failed step leaves BOT_DIR as it was, so it is tried again. */
export async function moveAgent(o: MoveOpts): Promise<MoveResult> {
  const { brain, id } = o
  const dry = !!o.dry
  const notes: string[] = []
  const out = (status: MoveStatus): MoveResult => ({ status, id, line: [`${id}:`, ...(notes.length ? [notes.join('; ')] : [status])].join(' ') })
  try {
    // In a brain that is one git repo, the rename, the link, the sessions and the git step happen under the repo
    // lock, so a sync (which commits and rebases) never sees the folder half way. Not a repo: no lock.
    const body = async (): Promise<MoveStatus | null> => {
      const f = await moveFolder(brain, id, dry)
      notes.push(f.line)
      if (f.status === 'conflict' || f.status === 'failed' || f.status === 'custom') return f.status
      changed = f.status !== 'done'
      moved = f.status === 'moved'
      for (const step of [() => moveSessions(brain, id, o.projectsRoot ?? defaultProjectsRoot(), dry), () => moveInGit(brain, id, dry)]) {
        const n = await step()
        if (n) { notes.push(n); changed ||= !n.startsWith('its sessions are in two') }
      }
      return null
    }
    let changed = false
    let moved = false
    const stop = dry ? await body() : await withRepoLock(brain, body, async (m: string) => { notes.push(m) })
    if (stop) return out(stop)
    if (o.envPath && existsSync(o.envPath)) {
      const text = await readFile(o.envPath, 'utf8')
      const cur = parseEnvFile(text).BOT_DIR
      const legacy = cur ? resolve(expandTilde(cur)) : ''
      if (cur && basename(legacy) === id && legacyAgentId(brain, legacy)) {
        if (!dry) {
          const next = join(dirname(dirname(legacy)), 'agents', id)
          await writeFileAtomic(o.envPath, setLiveEnvLine(text, 'BOT_DIR', next), { mode: (await lstat(o.envPath)).mode & 0o7777 }) // whole or not at all, same mode
        }
        notes.push(dry ? 'would point BOT_DIR at agents/' : 'BOT_DIR now points at agents/')
        changed = true
      }
    }
    return out(moved ? 'moved' : changed ? 'repaired' : 'done')
  } catch (e) {
    notes.push(`not finished (${msg(e)}); it is tried again at its next start`)
    return out('failed')
  }
}

export interface MoveDeps {
  hasSession?: (session: string) => Promise<boolean>
  /** Is something being done to this agent right now (its start/stop/restart lock)? */
  busy?: (home: string, name: string) => Promise<string | null>
  projectsRoot?: string
}

/**
 * Every declared agent whose folder is `<brain>/bots/<id>`, moved one at a time in name order. Running ones are
 * left (their session exists, or a start/stop/restart is in progress); the lock is held across the check and the move.
 */
export async function moveAgentFolders(home: string, o: MoveDeps & { dry?: boolean; brain?: string } = {}): Promise<MoveResult[]> {
  const brain = o.brain ?? brainRoot(home)
  const has = o.hasSession ?? tmuxHasSession
  const out: MoveResult[] = []
  const agents = realSync(agentsDirOf(brain))
  for (const { name, envPath, env } of ((await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? [])) {
    if (!env.BOT_DIR) continue
    const dir = resolve(expandTilde(env.BOT_DIR))
    const id = legacyAgentId(brain, dir)
    if (!id) {
      if (!(agents && realSync(dirname(dir)) === agents)) out.push({ status: 'custom', line: `${name}: its folder is not under bots/ in your brain; not touched` })
      continue
    }
    const one = async (): Promise<MoveResult> => {
      // A stop half way (renamed, no link) is finished even when it runs: nothing moves under it.
      const half = (await kind(join(legacyBotsDirOf(brain), id))) === null
      // With the lock held, a start/stop/restart cannot be going on: taking it was that check.
      const busy = o.busy ? await o.busy(home, name).catch(() => 'busy') : o.dry ? await botBusy(home, name).catch(() => 'busy') : null
      if (!half && ((await has(sessionOf(name, env)).catch(() => true)) || busy)) return { status: 'running', id, line: `${id}: running; it moves the next time it starts` }
      return moveAgent({ home, brain, id, envPath, dry: o.dry, projectsRoot: o.projectsRoot })
    }
    try {
      const r = o.dry || o.busy ? await one() : await withBotLock(home, name, 'restart', one, 0)
      out.push({ ...r, line: `${name}: ${r.line}` })
    } catch (e) {
      out.push(e instanceof BotBusyError || /cannot take the lock/.test(msg(e))
        ? { status: 'running', id, line: `${name}: being started or stopped; it moves the next time it starts` }
        : { status: 'failed', id, line: `${name}: ${msg(e)}` })
    }
  }
  return out
}

/**
 * Called by the watchdog before each launch, while its agent is down: makes the move if the folder is a
 * legacy one. Never throws, and never stops a launch; a failure is logged and the agent starts where it is.
 * Returns true when it changed BOT_DIR (the caller then reads the declaration again).
 */
export async function moveAtLaunch(home: string, envPath: string | undefined, botDir: string, log: (s: string) => Promise<unknown>, o: { brain?: string; projectsRoot?: string } = {}): Promise<boolean> {
  try {
    repairLegacyLink(botDir)
    const brain = o.brain ?? brainRoot(home)
    const id = legacyAgentId(brain, resolve(botDir))
    if (!id) return false
    const r = await moveAgent({ home, brain, id, envPath, projectsRoot: o.projectsRoot })
    if (r.status !== 'done') await log(`agents folder: ${r.line}`)
    return r.status === 'moved' || r.status === 'repaired'
  } catch (e) {
    await log(`agents folder: could not check (${msg(e)})`).catch(() => {})
    return false
  }
}

/** The path a tracked file had before the move, for the brain guard: `agents/<id>` -> `bots/<id>` at the end of a repo-relative folder, else null. */
export function legacyPathOf(prefix: string): string | null {
  const m = /^(.*?)agents\/((?:agent|bot)_[0-9a-f]{32})\/?$/.exec(prefix)
  return m ? `${m[1]}bots/${m[2]}` : null
}
