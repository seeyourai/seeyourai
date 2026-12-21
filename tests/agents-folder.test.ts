// An agent's folder moves from <brain>/bots/<id> to <brain>/agents/<id> (migration 003). Real folders in
// temp homes, a private tmux server for "running", and real git for the brain guard. Nothing sleeps.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { newSession } from '../src/lib/system/tmux.ts'
import { legacyAgentId, moveAgentFolders, moveAtLaunch, pendingAgentMoves, repairLegacyLink } from '../src/agents/folder-move.ts'
import { legacyPathOf } from '../src/brain/brain-root.ts'
import { agentsFolder, waitingToMove } from '../src/migrations/003-agents-folder.ts'
import { MIGRATIONS } from '../src/migrations/index.ts'
import { describeBrainFolder } from '../src/brain-care/folder.ts'
import { activeTranscript, escapeCwd, transcriptDir } from '../src/lib/core/transcript.ts'
import { rebaseAutostash } from '../src/lib/core/git.ts'
import { runMigrations } from '../src/lib/core/migrations.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { runWatchdogOnce } from '../src/session/watchdog.ts'
import { computeGuard } from '../src/brain/sync.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { SAFETY_MS } from './wait.ts'
import { mkdtempSync } from './tmp'

const OLD = 'bot_' + 'a'.repeat(32)
const NEW = 'agent_' + 'b'.repeat(32)
const THIRD = 'agent_' + 'c'.repeat(32)

let root: string
let home: string
let brain: string
let proj: string
const savedTmux = process.env.TMUX_TMPDIR

beforeAll(() => { process.env.TMUX_TMPDIR = mkdtempSync('/tmp/syaf-') })
afterAll(async () => {
  await killTestServer(process.env.TMUX_TMPDIR)
  rmSync(process.env.TMUX_TMPDIR!, { recursive: true, force: true })
  if (savedTmux === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = savedTmux
})
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-agentsfolder-')))
  home = join(root, 'home')
  brain = join(home, 'brain')
  proj = join(root, 'claude-projects')
  mkdirSync(proj)
  mkdirSync(join(home, 'bots'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A declared agent whose folder is <brain>/bots/<id> (or `dir`), holding one note. */
function declare(name: string, id: string, dir = join(brain, 'bots', id), extra: string[] = []): string {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
  writeFileSync(join(home, 'bots', `${name}.env`), [`BOT_DIR=${dir}`, `BOT_ID=${id}`, ...extra, ''].join('\n'))
  return dir
}
const none = async () => false
const free = async () => null
const opts = () => ({ brain, hasSession: none, busy: free, projectsRoot: proj })
const decl = (name: string) => readFileSync(join(home, 'bots', `${name}.env`), 'utf8')
/** A session folder Claude Code would have made for an agent that ran at `path` (named after the real path). */
const session = (path: string): string => {
  const d = join(proj, escapeCwd(path))
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 's1.jsonl'), '{}\n')
  return d
}
const realBrain = () => realpathSync(brain)

describe('a stopped agent', () => {
  test('moves, the old path is a link, BOT_DIR and its sessions follow', async () => {
    declare('helperbot', OLD)
    session(join(realBrain(), 'bots', OLD))
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['moved'])
    expect(lstatSync(join(brain, 'agents', OLD)).isDirectory()).toBe(true)
    expect(readlinkSync(join(brain, 'bots', OLD))).toBe(join('..', 'agents', OLD))
    expect(readFileSync(join(brain, 'bots', OLD, 'AGENTS.md'), 'utf8')).toBe('# helperbot\n')
    expect(decl('helperbot')).toContain(`BOT_DIR=${join(brain, 'agents', OLD)}\n`)
    // Claude Code keys by the real path: the session folder is under the new name, the old one is gone.
    expect(existsSync(join(proj, escapeCwd(join(realBrain(), 'agents', OLD)), 's1.jsonl'))).toBe(true)
    expect(existsSync(join(proj, escapeCwd(join(realBrain(), 'bots', OLD))))).toBe(false)
    expect(pendingAgentMoves(home, brain)).toEqual([])
  })

  test('run again: nothing is left to do', async () => {
    declare('helperbot', OLD)
    await moveAgentFolders(home, opts())
    expect(await moveAgentFolders(home, opts())).toEqual([])
  })

  test('a launch after the move finds its transcript under the new key', async () => {
    declare('helperbot', OLD)
    session(join(realBrain(), 'bots', OLD))
    await moveAgentFolders(home, opts())
    // Even looked up by the old path (a link), and with a stale session folder left under the old key.
    const stale = session(join(realBrain(), 'bots', OLD))
    const found = activeTranscript(join(brain, 'bots', OLD), proj)
    expect(found).toBe(join(proj, escapeCwd(join(realBrain(), 'agents', OLD)), 's1.jsonl'))
    expect(transcriptDir(join(brain, 'bots', OLD), proj)).not.toBe(stale)
  })

  test('both session folders exist: both are left as they are, nothing merged', async () => {
    declare('helperbot', OLD)
    const a = session(join(realBrain(), 'bots', OLD))
    const b = session(join(realBrain(), 'agents', OLD))
    writeFileSync(join(b, 'only-new.jsonl'), '{}\n')
    const r = await moveAgentFolders(home, opts())
    expect(r[0]!.line).toContain('two places')
    expect(readdirSync(a)).toEqual(['s1.jsonl'])
    expect(readdirSync(b).sort()).toEqual(['only-new.jsonl', 's1.jsonl'])
  })

  test('--dry-run only reports', async () => {
    declare('helperbot', OLD)
    session(join(realBrain(), 'bots', OLD))
    const before = decl('helperbot')
    const r = await moveAgentFolders(home, { ...opts(), dry: true })
    expect(r[0]!.line).toContain('would move')
    expect(existsSync(join(brain, 'agents'))).toBe(false)
    expect(decl('helperbot')).toBe(before)
    expect(existsSync(join(proj, escapeCwd(join(realBrain(), 'bots', OLD))))).toBe(true)
    expect((await agentsFolder.dryRun({ home, version: 'x' })).join('\n')).toContain('would move')
    expect(existsSync(join(brain, 'agents'))).toBe(false)
  })

  test('<brain>/bots is itself a link: the link it leaves is not dangling', async () => {
    mkdirSync(join(brain, 'store'), { recursive: true })
    symlinkSync('store', join(brain, 'bots'))
    declare('helperbot', OLD, join(brain, 'bots', OLD))
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['moved'])
    expect(readFileSync(join(brain, 'bots', OLD, 'AGENTS.md'), 'utf8')).toBe('# helperbot\n')
    expect(realpathSync(join(brain, 'bots', OLD))).toBe(realpathSync(join(brain, 'agents', OLD)))
    expect((await moveAgentFolders(home, opts())).length).toBe(0)
  })
})

describe('a stop half way', () => {
  test('renamed, no link: the link is made before anything makes an empty folder there', async () => {
    declare('helperbot', OLD)
    mkdirSync(join(brain, 'agents'))
    renameSync(join(brain, 'bots', OLD), join(brain, 'agents', OLD))
    expect(existsSync(join(brain, 'bots', OLD))).toBe(false)
    expect(repairLegacyLink(join(brain, 'bots', OLD))).toBe(true)
    expect(readFileSync(join(brain, 'bots', OLD, 'AGENTS.md'), 'utf8')).toBe('# helperbot\n')
    // and the move then finishes the rest
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['repaired'])
    expect(decl('helperbot')).toContain(`BOT_DIR=${join(brain, 'agents', OLD)}`)
  })

  test('renamed, no link, no repair yet: the move itself makes the link', async () => {
    declare('helperbot', OLD)
    mkdirSync(join(brain, 'agents'))
    renameSync(join(brain, 'bots', OLD), join(brain, 'agents', OLD))
    const r = await moveAgentFolders(home, { ...opts(), hasSession: async () => true }) // running or not: nothing moves under it
    expect(r.map(x => x.status)).toEqual(['repaired'])
    expect(lstatSync(join(brain, 'bots', OLD)).isSymbolicLink()).toBe(true)
  })

  test('linked but BOT_DIR and sessions not done: the rerun finishes them', async () => {
    declare('helperbot', OLD)
    session(join(realBrain(), 'bots', OLD))
    mkdirSync(join(brain, 'agents'))
    renameSync(join(brain, 'bots', OLD), join(brain, 'agents', OLD))
    symlinkSync(join('..', 'agents', OLD), join(brain, 'bots', OLD))
    expect(pendingAgentMoves(home, brain)).toEqual(['helperbot'])
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['repaired'])
    expect(decl('helperbot')).toContain(`BOT_DIR=${join(brain, 'agents', OLD)}`)
    expect(existsSync(join(proj, escapeCwd(join(realBrain(), 'agents', OLD)), 's1.jsonl'))).toBe(true)
  })

  test('both folders exist: left alone, nothing merged or deleted; the migration does not throw and is recorded', async () => {
    declare('helperbot', OLD)
    mkdirSync(join(brain, 'agents', OLD), { recursive: true })
    writeFileSync(join(brain, 'agents', OLD, 'other.md'), 'x')
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['conflict'])
    expect(readdirSync(join(brain, 'agents', OLD))).toEqual(['other.md'])
    expect(readFileSync(join(brain, 'bots', OLD, 'AGENTS.md'), 'utf8')).toBe('# helperbot\n')
    const ran = await runMigrations([agentsFolder], { home, version: 'x' })
    expect(ran[0]!.status).toBe('applied')
    expect(ran[0]!.lines.join('\n')).toContain('WARNING')
    expect(waitingToMove(home).join('\n')).toContain('helperbot')
  })
})

describe('a folder the owner chose', () => {
  test('is never touched, even named like an agent, or inside the brain somewhere else', async () => {
    const mine = declare('helperbot', OLD, join(root, 'mine', OLD))
    const inBrain = declare('gardenbot', NEW, join(brain, 'notes', NEW))
    const plain = declare('plainbot', THIRD, join(brain, 'bots', 'my-own-name'))
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['custom', 'custom', 'custom'])
    for (const d of [mine, inBrain, plain]) expect(lstatSync(d).isDirectory()).toBe(true)
    expect(existsSync(join(brain, 'agents'))).toBe(false)
    expect(pendingAgentMoves(home, brain)).toEqual([])
  })

  test('only exactly <brain>/bots/<id> is matched', () => {
    expect(legacyAgentId(brain, join(root, 'elsewhere', 'bots', OLD))).toBeNull()
    mkdirSync(join(brain, 'bots'), { recursive: true })
    expect(legacyAgentId(brain, join(brain, 'bots', OLD))).toBe(OLD)
    expect(legacyAgentId(brain, join(brain, 'bots', 'x', OLD))).toBeNull()
  })
})

describe('old and new side by side', () => {
  test('a bot_ folder and an agent_ folder: the old moves, the new is left', async () => {
    declare('helperbot', OLD)
    declare('gardenbot', NEW, join(brain, 'agents', NEW))
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['moved'])
    expect(readdirSync(join(brain, 'agents')).sort()).toEqual([NEW, OLD].sort())
    expect(lstatSync(join(brain, 'agents', NEW)).isSymbolicLink()).toBe(false)
    expect(describeBrainFolder(home, {}).contents.bots).toBe(2)
  })

  test('the brain card counts agents/ and bots/ together, an id once, and lists the agents still to move', () => {
    declare('helperbot', OLD)
    mkdirSync(join(brain, 'agents', NEW), { recursive: true })
    const d = describeBrainFolder(home, {})
    expect(d.contents.bots).toBe(2)
    expect(d.pendingMoves).toEqual(['helperbot'])
  })
})

describe('a running agent', () => {
  needs('tmux').test('is left (its tmux session exists), and moves when it is started; the migration is recorded either way', async () => {
    declare('helperbot', OLD, undefined, ['TMUX_SESSION=syaf-helper'])
    session(join(realBrain(), 'bots', OLD))
    expect(await newSession('syaf-helper', { cwd: root, command: ['sleep', '120'] })).toBe(true)
    const r = await moveAgentFolders(home, { brain, projectsRoot: proj }) // the real tmux, on the private server
    expect(r.map(x => x.status)).toEqual(['running'])
    expect(lstatSync(join(brain, 'bots', OLD)).isDirectory()).toBe(true)
    const ran = await runMigrations([agentsFolder], { home, version: 'x' })
    expect(ran[0]!.status).toBe('applied')
    expect(ran[0]!.lines.join('\n')).toContain('WARNING')
    expect(waitingToMove(home).join('\n')).toContain('helperbot')
    // its watchdog starts it again: the move happens while it is down
    const said: string[] = []
    const changed = await moveAtLaunch(home, join(home, 'bots', 'helperbot.env'), join(brain, 'bots', OLD), async s => void said.push(s), { brain, projectsRoot: proj })
    expect(changed).toBe(true)
    expect(said.join()).toContain('moved to agents/')
    expect(decl('helperbot')).toContain(`BOT_DIR=${join(brain, 'agents', OLD)}`)
    expect(existsSync(join(proj, escapeCwd(join(realBrain(), 'agents', OLD)), 's1.jsonl'))).toBe(true)
    expect(waitingToMove(home)).toEqual([])
    await execCapture(['tmux', 'kill-session', '-t', '=syaf-helper'])
  })

  test('is left while a start, stop or restart is in progress', async () => {
    declare('helperbot', OLD)
    const r = await moveAgentFolders(home, { ...opts(), busy: async () => 'helperbot is being restarted right now' })
    expect(r.map(x => x.status)).toEqual(['running'])
  })

  test('the real lock: held by another process step, the agent is left', async () => {
    declare('helperbot', OLD)
    const { withBotLock } = await import('../src/agents/lock.ts')
    let r: Awaited<ReturnType<typeof moveAgentFolders>> = []
    await withBotLock(home, 'helperbot', 'stop', async () => { r = await moveAgentFolders(home, { brain, hasSession: none, projectsRoot: proj }) })
    expect(r.map(x => x.status)).toEqual(['running'])
    expect(lstatSync(join(brain, 'bots', OLD)).isDirectory()).toBe(true)
  })

  test('the migration is in the list, after 002', () => {
    expect(MIGRATIONS.map(m => m.id).slice(1, 3)).toEqual(['002-bot-ids', '003-agents-folder'])
  })
})

describe('the watchdog', () => {
  test('a launch through the old path moves the folder first, and the agent starts in it', async () => {
    const dir = declare('pip', OLD)
    writeFileSync(join(dir, 'fake-mode'), 'quiet')
    const fake = join(home, 'claude')
    writeFileSync(fake, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, 'fixtures', 'fake-claude-bot.ts')}' "$@"\n`, { mode: 0o755 })
    const envPath = join(home, 'bots', 'pip.env')
    writeFileSync(envPath, [`BOT_DIR=${dir}`, 'GIT_SYNC=off', `BOT_CMD='${fake}'`, ''].join('\n'))
    const ctx = await resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath: envPath, botNameOverride: 'pip', env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, FAKE_CLAUDE_CACHE: join(home, 'cache') } })
    const logged: string[] = []
    writeFileSync(join(dir, 'fake-exit-on'), [ctx.logFile, 0, ''].join('\n'))
    await runWatchdogOnce(ctx, async m => void logged.push(m), 0, { staggerMs: 0, delivery: { cacheRoot: join(home, 'cache'), claudeVersion: async () => '2.1.335', waitMs: SAFETY_MS, pollMs: 50 }, tell: async () => {} })
    expect(logged.join('\n')).toContain('agents folder:')
    expect(lstatSync(join(brain, 'agents', OLD)).isDirectory()).toBe(true)
    expect(lstatSync(join(brain, 'bots', OLD)).isSymbolicLink()).toBe(true)
    expect(decl('pip')).toContain(`BOT_DIR=${join(brain, 'agents', OLD)}`)
    expect(existsSync(join(brain, 'agents', OLD, 'fake-env.json'))).toBe(true)
  })

  test('with a reload (the watchdog loop\'s), the launch right after the move already uses the new folder', async () => {
    const dir = declare('pip', OLD)
    writeFileSync(join(dir, 'fake-mode'), 'quiet')
    const fake = join(home, 'claude')
    writeFileSync(fake, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, 'fixtures', 'fake-claude-bot.ts')}' "$@"\n`, { mode: 0o755 })
    const envPath = join(home, 'bots', 'pip.env')
    writeFileSync(envPath, [`BOT_DIR=${dir}`, 'GIT_SYNC=off', `BOT_CMD='${fake}'`, ''].join('\n'))
    const at = { selfHarnessDir: '/opt/harness', botEnvPath: envPath, botNameOverride: 'pip', env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, FAKE_CLAUDE_CACHE: join(home, 'cache') } }
    const ctx = await resolveBotContext(at)
    writeFileSync(join(dir, 'fake-exit-on'), [ctx.logFile, 0, ''].join('\n'))
    let reloaded = 0
    const reload = async () => { reloaded++; return resolveBotContext(at) }
    await runWatchdogOnce(ctx, async () => {}, 0, { staggerMs: 0, reload, delivery: { cacheRoot: join(home, 'cache'), claudeVersion: async () => '2.1.335', waitMs: SAFETY_MS, pollMs: 50 }, tell: async () => {} })
    expect(reloaded).toBe(1)
    const env = JSON.parse(readFileSync(join(brain, 'agents', OLD, 'fake-env.json'), 'utf8'))
    expect(env.BOT_DIR).toBe(join(brain, 'agents', OLD))
  })
})

describe('a brain that is one git repo', () => {
  const git = (dir: string, ...a: string[]) => execCapture(['git', '-C', dir, ...a])
  const ident = async (dir: string) => { for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['commit.gpgsign', 'false']]) await git(dir, 'config', k!, v!) }

  /** A brain cloned from a bare origin, with one tracked agent folder holding a note and a picture. */
  async function repo(): Promise<string> {
    const origin = join(root, 'origin.git')
    mkdirSync(origin)
    await git(origin, 'init', '-q', '--bare', '-b', 'main')
    mkdirSync(brain, { recursive: true })
    await git(brain, 'init', '-q', '-b', 'main')
    await ident(brain)
    await git(brain, 'remote', 'add', 'origin', origin)
    declare('helperbot', OLD)
    writeFileSync(join(brain, 'bots', OLD, 'photo.png'), 'not really a png')
    await git(brain, 'add', '-A')
    expect((await git(brain, 'commit', '-qm', 'start')).code).toBe(0)
    expect((await git(brain, 'push', '-q', 'origin', 'main')).code).toBe(0)
    return origin
  }
  const tracked = async () => (await git(brain, 'ls-tree', '-r', '--name-only', 'HEAD')).stdout.split('\n').sort()

  test('the move is one commit, the link is kept out of git, and a rebase with autostash works', async () => {
    const origin = await repo()
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['moved'])
    expect(r[0]!.line).toContain('committed the move in git')
    expect((await git(brain, 'status', '--short')).stdout).toBe('')
    expect((await git(brain, 'log', '-1', '--format=%s')).stdout).toBe(`Move ${OLD} to agents/`)
    expect(await tracked()).toEqual([`agents/${OLD}/AGENTS.md`, `agents/${OLD}/photo.png`])
    expect(readFileSync(join(brain, '.git', 'info', 'exclude'), 'utf8')).toContain(`/bots/${OLD}`)
    // Another computer pushes; this one has uncommitted work and rebases with autostash, as the sync does.
    const other = join(root, 'other')
    await execCapture(['git', 'clone', '-q', origin, other])
    await ident(other)
    writeFileSync(join(other, 'elsewhere.md'), 'x')
    await git(other, 'add', '-A'); await git(other, 'commit', '-qm', 'more'); await git(other, 'push', '-q', 'origin', 'HEAD:main')
    writeFileSync(join(brain, 'agents', OLD, 'AGENTS.md'), '# edited\n')
    await git(brain, 'fetch', '-q', 'origin')
    expect(await rebaseAutostash(join(brain, 'bots', OLD), 'origin/main')).toBe(true)
    expect(readFileSync(join(brain, 'agents', OLD, 'AGENTS.md'), 'utf8')).toBe('# edited\n')
  })

  test('without the git step, the same rebase fails: the deletions behind the link are what it guards against', async () => {
    const origin = await repo()
    // what the first version did: rename and link only
    mkdirSync(join(brain, 'agents'))
    renameSync(join(brain, 'bots', OLD), join(brain, 'agents', OLD))
    symlinkSync(join('..', 'agents', OLD), join(brain, 'bots', OLD))
    const other = join(root, 'other')
    await execCapture(['git', 'clone', '-q', origin, other])
    await ident(other)
    writeFileSync(join(other, 'elsewhere.md'), 'x')
    await git(other, 'add', '-A'); await git(other, 'commit', '-qm', 'more'); await git(other, 'push', '-q', 'origin', 'HEAD:main')
    await git(brain, 'fetch', '-q', 'origin')
    expect(await rebaseAutostash(brain, 'origin/main')).toBe(false)
  })

  test('a moved picture is a move, not a new working file to hold back', async () => {
    await repo()
    await moveAgentFolders(home, opts())
    const botDir = join(brain, 'bots', OLD)
    const ctx = makeTestCtx('helper', { botDir, stateDir: join(botDir, '.watchdog') })
    mkdirSync(ctx.stateDir, { recursive: true })
    expect((await computeGuard(ctx, [])).held).toEqual([])
    writeFileSync(join(botDir, 'other.png'), 'a different picture')
    expect((await computeGuard(ctx, [])).held.map(h => h.path)).toEqual([`agents/${OLD}/other.png`])
  })

  test('someone else\'s staged work is not committed with the move', async () => {
    await repo()
    writeFileSync(join(brain, 'unrelated.md'), 'x')
    await git(brain, 'add', 'unrelated.md')
    const head = (await git(brain, 'rev-parse', 'HEAD')).stdout
    const r = await moveAgentFolders(home, opts())
    expect(r[0]!.line).toContain('not committed yet')
    expect((await git(brain, 'rev-parse', 'HEAD')).stdout).toBe(head)
    expect((await git(brain, 'diff', '--cached', '--name-only')).stdout).toContain('unrelated.md')
  })

  test('a tracked file deleted before the move still moves: the deletion stays an unstaged change, the rest is committed', async () => {
    const origin = await repo()
    rmSync(join(brain, 'bots', OLD, 'photo.png'))
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['moved'])
    expect(await tracked()).toEqual([`agents/${OLD}/AGENTS.md`, `agents/${OLD}/photo.png`])
    expect((await git(brain, 'status', '--short')).stdout).toBe(`D agents/${OLD}/photo.png`) // unstaged (second column); the helper trims the leading space
    expect((await git(brain, 'diff', '--cached', '--name-only')).stdout).toBe('')
    // the old paths are not left as staged deletions, and a rebase with autostash still works
    const other = join(root, 'other')
    await execCapture(['git', 'clone', '-q', origin, other])
    await ident(other)
    writeFileSync(join(other, 'elsewhere.md'), 'x')
    await git(other, 'add', '-A'); await git(other, 'commit', '-qm', 'more'); await git(other, 'push', '-q', 'origin', 'HEAD:main')
    await git(brain, 'fetch', '-q', 'origin')
    expect(await rebaseAutostash(join(brain, 'bots', OLD), 'origin/main')).toBe(true)
  })

  test('a stop between the old two git steps (old paths staged as deleted, new ones untracked) is finished from the last commit', async () => {
    await repo()
    mkdirSync(join(brain, 'agents'))
    renameSync(join(brain, 'bots', OLD), join(brain, 'agents', OLD))
    symlinkSync(join('..', 'agents', OLD), join(brain, 'bots', OLD))
    await git(brain, 'rm', '-r', '--cached', '-q', '--', `bots/${OLD}`)
    expect((await git(brain, 'status', '--short')).stdout).toContain(`D  bots/${OLD}/AGENTS.md`)
    const r = await moveAgentFolders(home, opts())
    expect(r[0]!.line).toContain('committed the move in git (from the last commit)')
    expect(await tracked()).toEqual([`agents/${OLD}/AGENTS.md`, `agents/${OLD}/photo.png`])
    expect((await git(brain, 'status', '--short')).stdout).toBe('')
    const again = await moveAgentFolders(home, opts())
    expect(again).toEqual([]) // BOT_DIR is at agents/ now: nothing is waiting
  })

  test('a conflicted index entry under the old folder: the git step is refused, the move stays pending, nothing is dropped', async () => {
    await repo()
    const blob = (await git(brain, 'rev-parse', `HEAD:bots/${OLD}/AGENTS.md`)).stdout
    const w = await execCapture(['git', '-C', brain, 'update-index', '--index-info'], { stdin: [1, 2, 3].map(n => `100644 ${blob} ${n}\tbots/${OLD}/AGENTS.md`).join('\n') + '\n' })
    expect(w.code).toBe(0)
    const head = (await git(brain, 'rev-parse', 'HEAD')).stdout
    const r = await moveAgentFolders(home, opts())
    expect(r.map(x => x.status)).toEqual(['failed'])
    expect(r[0]!.line).toContain('unresolved conflict')
    expect((await git(brain, 'rev-parse', 'HEAD')).stdout).toBe(head)
    expect((await git(brain, 'ls-files', '-u')).stdout).toContain(`bots/${OLD}/AGENTS.md`)
    expect(readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8')).toContain(`BOT_DIR=${join(brain, 'bots', OLD)}`)
    expect(pendingAgentMoves(home, brain)).toEqual(['helperbot'])
  })

  test('a file staged by hand under the old folder keeps its staged entry at the new path, but is not in the move commit', async () => {
    await repo()
    writeFileSync(join(brain, 'bots', OLD, 'extra.md'), 'new, staged by hand')
    await git(brain, 'add', `bots/${OLD}/extra.md`)
    const r = await moveAgentFolders(home, opts())
    expect(r[0]!.line).toContain('committed the move in git')
    expect(await tracked()).toEqual([`agents/${OLD}/AGENTS.md`, `agents/${OLD}/photo.png`])
    expect((await git(brain, 'show', '--name-only', '--format=', 'HEAD')).stdout).not.toContain('extra.md')
    expect((await git(brain, 'diff', '--cached', '--name-only')).stdout).toBe(`agents/${OLD}/extra.md`)
  })

  test('an agent that is its own repo moves with it: no git work in the brain', async () => {
    declare('helperbot', OLD)
    await git(join(brain, 'bots', OLD), 'init', '-q', '-b', 'main')
    const r = await moveAgentFolders(home, opts())
    expect(r[0]!.line).not.toContain('git')
    expect((await git(join(brain, 'agents', OLD), 'rev-parse', '--is-inside-work-tree')).stdout).toBe('true')
  })

  test('the old path of a repo-relative agent folder', () => {
    expect(legacyPathOf(`agents/${OLD}`)).toBe(`bots/${OLD}`)
    expect(legacyPathOf(`brain/agents/${NEW}/`)).toBe(`brain/bots/${NEW}`)
    expect(legacyPathOf(`bots/${OLD}`)).toBeNull()
    expect(legacyPathOf('')).toBeNull()
    expect(legacyPathOf('agents/mine')).toBeNull()
  })
})
