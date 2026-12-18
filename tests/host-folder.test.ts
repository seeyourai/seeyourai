// The Host in a one-repo brain (lib/bot/host-folder.ts, migration 006): a new one is made at
// <top>/host-<computer> with the shared-memory import and GIT_SYNC on, and an older one at
// <brain>/agents/<id> is moved there once. Real files and real git in temp homes; nothing is started.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { execCapture } from '../src/lib/system/proc.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { ensureMaintainer, type EnsureDeps } from '../src/commands/maintainer.ts'
import type { NewBotDeps } from '../src/commands/bot-new.ts'
import { HOST_MOVE_NOTE, HOST_MOVED_MARK, LAUNCH_LOCK_WAIT_SEC, hostMoveConflict, hostFolderFor, hostFolderSlug, moveHostAtLaunch, moveHostFolder, pendingHostMove } from '../src/lib/bot/host-folder.ts'
import { computerIdOf } from '../src/lib/system/computer-id.ts'
import { hostFolder, hostWaitingToMove } from '../src/migrations/006-host-folder.ts'
import { MIGRATIONS } from '../src/migrations/index.ts'

const ID = 'agent_' + 'd'.repeat(32)

let root: string
let home: string
let bh: string
let harness: string
let top: string
let proj: string

const git = (cwd: string, ...args: string[]) => execCapture(['git', '-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args])

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-hostfolder-')))
  home = join(root, 'home')
  bh = join(home, '.seeyourai')
  harness = join(root, 'harness')
  top = join(root, 'brain')
  proj = join(root, 'claude-projects')
  for (const d of [join(bh, 'bots'), join(harness, 'src', 'commands'), join(harness, 'channels', 'web'), join(harness, 'channels', 'mail'), proj]) mkdirSync(d, { recursive: true })
  writeFileSync(join(harness, 'src', 'commands', 'inject.ts'), '')
  for (const c of ['web', 'mail']) writeFileSync(join(harness, 'channels', c, 'server.ts'), '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A one-repo brain: git, shared/memory/MEMORY.md, one ordinary agent beside it; the install's brain root. */
async function oneRepoBrain(): Promise<void> {
  mkdirSync(join(top, 'shared', 'memory'), { recursive: true })
  writeFileSync(join(top, 'shared', 'memory', 'MEMORY.md'), '# Shared\n')
  await git(top, 'init', '-q', '-b', 'main')
  await git(top, 'add', '-A')
  await git(top, 'commit', '-q', '-m', 'start')
  writeFileSync(join(bh, 'config'), `BRAIN_ROOT=${top}\n`)
}

/** An ordinary agent, declared by hand. */
function agent(name = 'helperbot'): void {
  const dir = join(top, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_ID=agent_${'1'.repeat(32)}\nBOT_DIR=${dir}\nBOT_CMD='claude'\n`)
}

/** A Host made before this change: at <brain>/agents/<id>, web only, GIT_SYNC=off, with memory and a schedule. */
function oldHost(brain = top): string {
  const dir = join(brain, 'agents', ID)
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# host\n\nLooks after this computer.\n')
  writeFileSync(join(dir, 'memory', 'this-computer.md'), 'disk: plenty\n')
  writeFileSync(join(dir, 'schedules', 'health.md'), '---\ncron: 0 9 * * *\n---\nCheck health.\n')
  writeFileSync(join(bh, 'bots', 'host.env'), `BOT_ID=${ID}\nBOT_DIR=${dir}\nBOT_ROLE=maintainer\nGIT_SYNC=off\nBOT_CMD=claude --permission-mode auto\n`)
  return dir
}

/** This computer's tag in a folder name (lib/bot/host-folder.ts computerTag). */
const tag = () => computerIdOf(bh).slice(5, 11)

/** A Host folder another computer pushed to the brain's remote, not here: a bare remote that has it, top tracking it. */
async function remoteOnlyHost(folder: string): Promise<void> {
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(top, 'remote', 'add', 'origin', remote)
  mkdirSync(join(top, folder))
  writeFileSync(join(top, folder, 'AGENTS.md'), 'theirs\n')
  await git(top, 'add', '-A')
  await git(top, 'commit', '-q', '-m', 'their host')
  await git(top, 'push', '-q', '-u', 'origin', 'main')
  await git(top, 'reset', '-q', '--hard', 'HEAD~1')
  expect(existsSync(join(top, folder))).toBe(false)
}

/** A repository with shared/memory at its top, and the install's brain root two folders down inside it. */
async function nestedBrain(): Promise<{ top: string; brain: string }> {
  const outer = join(root, 'outer')
  mkdirSync(join(outer, 'shared', 'memory'), { recursive: true })
  writeFileSync(join(outer, 'shared', 'memory', 'MEMORY.md'), '# Shared\n')
  await git(outer, 'init', '-q', '-b', 'main')
  const brain = join(outer, 'projects', 'demo', 'brain')
  mkdirSync(brain, { recursive: true })
  writeFileSync(join(bh, 'config'), `BRAIN_ROOT=${brain}\n`)
  return { top: outer, brain }
}

const envOf = (name: string) => parseEnvFile(readFileSync(join(bh, 'bots', `${name}.env`), 'utf8'))
const newBotDeps: Partial<NewBotDeps> = { hasSession: async () => false, which: () => null, ready: { which: () => '/usr/bin/claude', path: async () => null }, hostName: () => 'Demo-Mac.local' }
const ensure = (over: Partial<EnsureDeps> = {}) => ensureMaintainer({ seeyouraiHome: bh, harnessDir: harness, home, newBotDeps, ...over })
/** A Host that is down. A function: `proj` is set per test. */
const downOpts = () => ({ hasSession: async () => false, busy: async () => null, projectsRoot: proj, hostName: () => 'demo-mac' })

describe('the folder name', () => {
  test('the hostname\'s first label, lower case, safe; a taken one gets a number', () => {
    expect(hostFolderSlug('Demo-Mac.local')).toBe('demo-mac')
    expect(hostFolderSlug('demo host_2')).toBe('demo-host-2')
    expect(hostFolderSlug('...')).toBe('computer')
    const taken = new Set([join(top, 'host-demo-mac'), join(top, 'host-demo-mac-2')])
    expect(hostFolderFor(top, 'demo-mac', p => taken.has(p))).toBe(join(top, 'host-demo-mac-3'))
  })

  test('a generic or taken hostname gets this computer\'s tag, the same each time', () => {
    const cid = 'host_abc123' + '0'.repeat(26)
    expect(hostFolderFor(top, 'MacBook-Pro.local', () => false, cid)).toBe(join(top, 'host-macbook-pro-abc123'))
    expect(hostFolderFor(top, 'ubuntu', () => false, cid)).toBe(join(top, 'host-ubuntu-abc123'))
    expect(hostFolderFor(top, 'demo-mac', () => false, cid)).toBe(join(top, 'host-demo-mac'))
    expect(hostFolderFor(top, 'demo-mac', p => p === join(top, 'host-demo-mac'), cid)).toBe(join(top, 'host-demo-mac-abc123'))
  })
})

describe('a new Host', () => {
  test('in a plain brain: agents/<id>, GIT_SYNC off, no shared import (as before)', async () => {
    mkdirSync(join(home, 'agents', 'helperbot'), { recursive: true })
    writeFileSync(join(bh, 'bots', 'helperbot.env'), `BOT_ID=agent_${'1'.repeat(32)}\nBOT_DIR=${join(home, 'agents', 'helperbot')}\nBOT_CMD='claude'\n`)
    expect(await ensure()).toMatchObject({ made: true, name: 'host' })
    const env = envOf('host')
    expect(env.BOT_DIR).toBe(join(bh, 'brain', 'agents', env.BOT_ID!))
    expect(env.GIT_SYNC).toBe('off')
    expect(readFileSync(join(env.BOT_DIR!, 'AGENTS.md'), 'utf8')).not.toContain('shared/memory')
  })

  test('in a one-repo brain: host-<computer> beside shared/, the shared import, GIT_SYNC on, still web only', async () => {
    await oneRepoBrain()
    agent()
    expect(await ensure()).toMatchObject({ made: true, name: 'host' })
    const env = envOf('host')
    expect(env.BOT_DIR).toBe(join(top, 'host-demo-mac'))
    expect(env.GIT_SYNC).toBe('auto')
    expect(env.BOT_CMD).not.toContain('server:mail')
    const md = readFileSync(join(top, 'host-demo-mac', 'AGENTS.md'), 'utf8')
    expect(md).toContain('@../shared/memory/MEMORY.md')
    expect(md).toContain('@memory/MEMORY.md')
    expect(Object.keys(JSON.parse(readFileSync(join(top, 'host-demo-mac', '.mcp.json'), 'utf8')).mcpServers)).toEqual(['web'])
    expect(existsSync(join(top, 'agents'))).toBe(false)
  })

  test('another computer\'s Host of the same name is already there: the next number, and that folder is left alone', async () => {
    await oneRepoBrain()
    agent()
    mkdirSync(join(top, 'host-demo-mac'))
    writeFileSync(join(top, 'host-demo-mac', 'AGENTS.md'), 'theirs\n')
    await ensure()
    expect(envOf('host').BOT_DIR).toBe(join(top, `host-demo-mac-${tag()}`))
    expect(readFileSync(join(top, 'host-demo-mac', 'AGENTS.md'), 'utf8')).toBe('theirs\n')
  })

  test('another computer\'s Host only on the brain\'s remote: not taken here either', async () => {
    await oneRepoBrain()
    agent()
    await remoteOnlyHost('host-demo-mac')
    await ensure()
    expect(envOf('host').BOT_DIR).toBe(join(top, `host-demo-mac-${tag()}`))
  })

  test('its .gitignore keeps this computer\'s own state out of the brain repo', async () => {
    await oneRepoBrain()
    agent()
    await ensure()
    const dir = envOf('host').BOT_DIR!
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('/.watchdog/\n/.mcp.json\n/.claude/settings.local.json\n')
    expect((await git(top, 'status', '--porcelain', '--untracked-files=all')).stdout).not.toContain('.mcp.json')
  })

  test('a brain nested deep in another repository is a plain brain: agents/<id>, GIT_SYNC off', async () => {
    const outer = await nestedBrain()
    mkdirSync(join(outer.brain, 'helperbot'))
    writeFileSync(join(bh, 'bots', 'helperbot.env'), `BOT_ID=agent_${'1'.repeat(32)}\nBOT_DIR=${join(outer.brain, 'helperbot')}\nBOT_CMD='claude'\n`)
    expect(await ensure()).toMatchObject({ made: true })
    const env = envOf('host')
    expect(env.BOT_DIR).toBe(join(outer.brain, 'agents', env.BOT_ID!))
    expect(env.GIT_SYNC).toBe('off')
    expect(existsSync(join(outer.top, 'host-demo-mac'))).toBe(false)
  })
})

describe('an older Host moves once', () => {
  test('moved with its memory and schedules; a link stays; BOT_DIR, GIT_SYNC, the import and its sessions follow', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const sess = join(proj, escapeCwd(old))
    mkdirSync(sess, { recursive: true })
    writeFileSync(join(sess, 's1.jsonl'), '{}\n')
    expect(pendingHostMove(bh)).toBe('host')

    const r = await moveHostFolder(bh, downOpts())
    expect(r?.status).toBe('moved')
    const to = join(top, 'host-demo-mac')
    expect(lstatSync(to).isDirectory()).toBe(true)
    expect(readlinkSync(old)).toBe(join('..', 'host-demo-mac'))
    expect(readFileSync(join(to, 'memory', 'this-computer.md'), 'utf8')).toBe('disk: plenty\n')
    expect(readFileSync(join(to, 'schedules', 'health.md'), 'utf8')).toContain('cron: 0 9 * * *')
    const md = readFileSync(join(to, 'AGENTS.md'), 'utf8')
    expect(md.startsWith('# host\n\nLooks after this computer.\n')).toBe(true)
    expect(md).toContain('\n@memory/MEMORY.md\n@../shared/memory/MEMORY.md\n')
    const env = envOf('host')
    expect(env.BOT_DIR).toBe(to)
    expect(env.GIT_SYNC).toBe('auto')
    expect(env.BOT_ROLE).toBe('maintainer')
    expect(existsSync(join(proj, escapeCwd(to), 's1.jsonl'))).toBe(true)
    expect(existsSync(sess)).toBe(false)
    expect(existsSync(join(bh, HOST_MOVE_NOTE))).toBe(false)
    // the link is kept out of git; the new folder is there for the Host's own sync to commit
    expect(readFileSync(join(top, '.git', 'info', 'exclude'), 'utf8')).toContain(`/agents/${ID}`)
    const st = (await git(top, 'status', '--porcelain', '--untracked-files=all')).stdout
    expect(st).toContain('host-demo-mac/memory/this-computer.md')
    expect(st).not.toContain('agents/')

    // run again: nothing to do, nothing changed
    const before = readFileSync(join(to, 'AGENTS.md'), 'utf8')
    expect(await moveHostFolder(bh, downOpts())).toBeNull()
    expect(pendingHostMove(bh)).toBeNull()
    expect(readFileSync(join(to, 'AGENTS.md'), 'utf8')).toBe(before)
  })

  test('moved back by hand: it stays there', async () => {
    await oneRepoBrain()
    const old = oldHost()
    await moveHostFolder(bh, downOpts())
    rmSync(old)
    renameSync(join(top, 'host-demo-mac'), old)
    writeFileSync(join(bh, 'bots', 'host.env'), `BOT_ID=${ID}\nBOT_DIR=${old}\nBOT_ROLE=maintainer\nGIT_SYNC=off\n`)
    expect(pendingHostMove(bh)).toBeNull()
    expect(await moveHostFolder(bh, downOpts())).toBeNull()
    expect(lstatSync(old).isDirectory()).toBe(true)
  })

  test('the import is not added twice', async () => {
    await oneRepoBrain()
    const old = oldHost()
    writeFileSync(join(old, 'AGENTS.md'), '# host\n\n@memory/MEMORY.md\n@../shared/memory/MEMORY.md\n')
    await moveHostFolder(bh, downOpts())
    expect(readFileSync(join(top, 'host-demo-mac', 'AGENTS.md'), 'utf8')).toBe('# host\n\n@memory/MEMORY.md\n@../shared/memory/MEMORY.md\n')
  })

  test('tracked files at the old path are moved in git, not left as deletions', async () => {
    await oneRepoBrain()
    oldHost()
    await git(top, 'add', '-A')
    await git(top, 'commit', '-q', '-m', 'host by hand')
    await moveHostFolder(bh, downOpts())
    const st = (await git(top, 'status', '--porcelain')).stdout
    expect(st).not.toContain(' D ')
    expect((await git(top, 'ls-files', 'host-demo-mac')).stdout).toContain('host-demo-mac/memory/this-computer.md')
  })

  test('--dry-run says what it would do and changes nothing', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const r = await moveHostFolder(bh, { ...downOpts(), dry: true })
    expect(r?.line).toContain('would move agents/')
    expect(lstatSync(old).isDirectory()).toBe(true)
    expect(existsSync(join(top, 'host-demo-mac'))).toBe(false)
    expect(envOf('host').BOT_DIR).toBe(old)
  })

  test('a stop right after the rename is finished by the next run', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const to = join(top, 'host-demo-mac')
    writeFileSync(join(bh, HOST_MOVE_NOTE), `${to}\n`)
    renameSync(old, to)
    const r = await moveHostFolder(bh, downOpts())
    expect(r?.status).toBe('repaired')
    expect(readlinkSync(old)).toBe(join('..', 'host-demo-mac'))
    expect(envOf('host').BOT_DIR).toBe(to)
    expect(existsSync(join(bh, HOST_MOVE_NOTE))).toBe(false)
  })

  test('a stop after the link, before BOT_DIR, is finished too', async () => {
    await oneRepoBrain()
    const old = oldHost()
    await moveHostFolder(bh, downOpts())
    writeFileSync(join(bh, 'bots', 'host.env'), readFileSync(join(bh, 'bots', 'host.env'), 'utf8').replace(`BOT_DIR=${join(top, 'host-demo-mac')}`, `BOT_DIR=${old}`))
    rmSync(join(bh, HOST_MOVED_MARK)) // written after BOT_DIR: a stop before it has none
    const r = await moveHostFolder(bh, downOpts())
    expect(r?.status).toBe('repaired')
    expect(envOf('host').BOT_DIR).toBe(join(top, 'host-demo-mac'))
    expect(existsSync(join(top, 'host-demo-mac-2'))).toBe(false)
  })

  test('running: left for its next start; nothing moved', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const r = await moveHostFolder(bh, { ...downOpts(), hasSession: async () => true })
    expect(r?.status).toBe('running')
    expect(lstatSync(old).isDirectory()).toBe(true)
    expect(envOf('host').BOT_DIR).toBe(old)
  })

  test('a plain brain, or a Host at a folder the owner chose: not touched', async () => {
    const plain = join(root, 'plain')
    const old = oldHost(plain)
    writeFileSync(join(bh, 'config'), `BRAIN_ROOT=${plain}\n`)
    expect(await moveHostFolder(bh, downOpts())).toBeNull()
    expect(lstatSync(old).isDirectory()).toBe(true)

    await oneRepoBrain()
    const chosen = join(root, 'elsewhere')
    mkdirSync(chosen)
    writeFileSync(join(bh, 'bots', 'host.env'), `BOT_ID=${ID}\nBOT_DIR=${chosen}\nBOT_ROLE=maintainer\n`)
    expect(await moveHostFolder(bh, downOpts())).toBeNull()
  })

  test('at launch: only the Host\'s own watchdog moves it', async () => {
    await oneRepoBrain()
    agent()
    oldHost()
    const logs: string[] = []
    const log = async (s: string) => { logs.push(s) }
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'helperbot.env'), log, downOpts())).toBe(false)
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'host.env'), log, downOpts())).toBe(true)
    expect(logs[0]).toContain('host folder: host: moved')
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'host.env'), log, downOpts())).toBe(false)
  })

  test('the link cannot be made and the folder cannot be put back: the note and the memory are kept, and nothing more is done', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const to = join(top, 'host-demo-mac')
    // Something makes a folder at the old path between the rename and the link (not empty: no rename over it).
    const afterRename = async () => { mkdirSync(join(old, '.watchdog'), { recursive: true }); writeFileSync(join(old, '.watchdog', 'harness.log'), 'x\n') }
    const r = await moveHostFolder(bh, { ...downOpts(), afterRename })
    expect(r?.status).toBe('conflict')
    expect(readFileSync(join(to, 'memory', 'this-computer.md'), 'utf8')).toBe('disk: plenty\n')
    expect(readFileSync(join(bh, HOST_MOVE_NOTE), 'utf8').trim()).toBe(to)
    expect(envOf('host').BOT_DIR).toBe(old)
    // The next run does not move the stray folder somewhere else and lose the real one.
    const again = await moveHostFolder(bh, downOpts())
    expect(again?.status).toBe('conflict')
    expect(again?.line).toContain('host-demo-mac')
    expect(existsSync(join(top, `host-demo-mac-${tag()}`))).toBe(false)
    expect(existsSync(join(top, 'host-demo-mac-2'))).toBe(false)
    expect(lstatSync(old).isDirectory()).toBe(true)
    expect(readFileSync(join(to, 'memory', 'this-computer.md'), 'utf8')).toBe('disk: plenty\n')
    expect(envOf('host').BOT_DIR).toBe(old)
  })

  test('the link cannot be made but the folder goes back: as before, and the note is removed', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const r = await moveHostFolder(bh, { ...downOpts(), afterRename: async () => { mkdirSync(old) } })
    expect(r?.status).toBe('failed')
    expect(readFileSync(join(old, 'memory', 'this-computer.md'), 'utf8')).toBe('disk: plenty\n')
    expect(existsSync(join(top, 'host-demo-mac'))).toBe(false)
    expect(existsSync(join(bh, HOST_MOVE_NOTE))).toBe(false)
    expect(envOf('host').BOT_DIR).toBe(old)
  })

  test('another computer\'s Host folder only on the remote: the move picks another name', async () => {
    await oneRepoBrain()
    await remoteOnlyHost('host-demo-mac')
    oldHost()
    const r = await moveHostFolder(bh, downOpts())
    expect(r?.status).toBe('moved')
    expect(envOf('host').BOT_DIR).toBe(join(top, `host-demo-mac-${tag()}`))
    expect(readFileSync(join(top, `host-demo-mac-${tag()}`, '.gitignore'), 'utf8')).toContain('/.mcp.json')
  })

  test('the brain repo\'s lock is held (a stale lock too): not moved now, nothing changed', async () => {
    await oneRepoBrain()
    const old = oldHost()
    mkdirSync(join(top, '.git', 'seeyourai-sync.lock'))
    const r = await moveHostFolder(bh, { ...downOpts(), lockWaitSec: 0 })
    expect(r?.status).toBe('failed')
    expect(r?.line).toContain('locked')
    expect(lstatSync(old).isDirectory()).toBe(true)
    expect(existsSync(join(top, 'host-demo-mac'))).toBe(false)
    expect(existsSync(join(bh, HOST_MOVE_NOTE))).toBe(false)
    expect(envOf('host').BOT_DIR).toBe(old)
    const logs: string[] = []
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'host.env'), async s => { logs.push(s) }, { ...downOpts(), lockWaitSec: 0 })).toBe(false)
    expect(logs[0]).toContain('locked')
    expect(existsSync(join(top, '.git', 'seeyourai-sync.lock'))).toBe(true) // someone else's: left alone
  })

  test('a stopped move is named by the migrate reminder; a plain pending one still says next start', async () => {
    await oneRepoBrain()
    const old = oldHost()
    expect(hostMoveConflict(bh)).toBeNull()
    expect(hostWaitingToMove(bh)[0]).toContain('moves at its next start')
    const to = join(top, 'host-demo-mac')
    const afterRename = async () => { mkdirSync(join(old, '.watchdog'), { recursive: true }); writeFileSync(join(old, '.watchdog', 'harness.log'), 'x\n') }
    expect((await moveHostFolder(bh, { ...downOpts(), afterRename }))?.status).toBe('conflict')
    const line = hostWaitingToMove(bh)
    expect(line).toHaveLength(1)
    expect(line[0]).toContain('stopped')
    expect(line[0]).toContain('host-demo-mac')
    expect(line[0]).toContain(HOST_MOVE_NOTE)
    expect(line[0]).not.toContain('moves at its next start')
    expect(existsSync(to)).toBe(true)
  })

  test('a link that leads nowhere useful is a named conflict', async () => {
    await oneRepoBrain()
    const old = oldHost()
    mkdirSync(join(root, 'elsewhere'))
    rmSync(old, { recursive: true })
    symlinkSync(join(root, 'elsewhere'), old)
    expect(hostWaitingToMove(bh)[0]).toContain('link that does not lead to a host- folder')
  })

  test('at launch the lock is waited for only a few seconds', async () => {
    expect(LAUNCH_LOCK_WAIT_SEC).toBeLessThanOrEqual(5)
    await oneRepoBrain()
    const old = oldHost()
    mkdirSync(join(top, '.git', 'seeyourai-sync.lock'))
    const logs: string[] = []
    const t = Date.now()
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'host.env'), async s => { logs.push(s) }, downOpts())).toBe(false)
    expect(Date.now() - t).toBeLessThan(15_000)
    expect(logs[0]).toContain('locked')
    expect(lstatSync(old).isDirectory()).toBe(true)
  }, 20_000)

  test('a half-done move while the Host runs: left for its next start', async () => {
    await oneRepoBrain()
    const old = oldHost()
    const to = join(top, 'host-demo-mac')
    writeFileSync(join(bh, HOST_MOVE_NOTE), `${to}\n`)
    renameSync(old, to)
    const r = await moveHostFolder(bh, { ...downOpts(), hasSession: async () => true })
    expect(r?.status).toBe('running')
    expect(existsSync(old)).toBe(false)
    expect(envOf('host').BOT_DIR).toBe(old)
    expect(existsSync(join(bh, HOST_MOVE_NOTE))).toBe(true)
  })

  test('a brain nested deep in another repository: never moved out', async () => {
    const outer = await nestedBrain()
    const old = oldHost(outer.brain)
    expect(pendingHostMove(bh)).toBeNull()
    expect(await moveHostFolder(bh, downOpts())).toBeNull()
    expect(await moveHostAtLaunch(bh, join(bh, 'bots', 'host.env'), async () => {}, downOpts())).toBe(false)
    expect(lstatSync(old).isDirectory()).toBe(true)
    expect(existsSync(join(outer.top, 'host-demo-mac'))).toBe(false)
  })

  test('migration 006 is listed, in number order with no number used twice, and says when there is nothing to move', async () => {
    const numbers = MIGRATIONS.map(m => m.id.slice(0, 3))
    expect(MIGRATIONS.map(m => m.id)).toContain('006-host-folder')
    expect(numbers).toEqual([...new Set(numbers)].sort())
    expect(await hostFolder.run({ home: bh, version: 'test' })).toEqual(['no Host waits to move'])
  })
})
