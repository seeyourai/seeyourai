// `seeyourai agent move`: the folder, BOT_DIR and Claude Code's session folder move together. Temp folders
// only; stop/start are stubs (no tmux, no real ~/.claude, no real ~/.seeyourai).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { moveAgentTo, MoveError, type AgentMoveOpts } from '../src/lib/bot/agent-move.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { describeBrainFolder } from '../src/lib/core/brain-folder.ts'
import { mkdtempSync } from './tmp'

let root: string
let brain: string
let proj: string
let envPath: string
let src: string
let calls: string[]
let running: boolean

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-agentmove-')))
  brain = join(root, 'demo-brain')
  proj = join(root, 'claude-projects')
  mkdirSync(join(root, 'user'), { recursive: true })
  mkdirSync(join(root, 'bots'), { recursive: true })
  mkdirSync(brain, { recursive: true })
  mkdirSync(proj)
  src = join(root, 'elsewhere', 'helperbot')
  mkdirSync(join(src, 'memory'), { recursive: true })
  writeFileSync(join(src, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(src, 'memory', 'a.md'), 'note\n')
  envPath = join(root, 'bots', 'helperbot.env')
  writeFileSync(envPath, `BOT_DIR=${src}\nBOT_NAME=helperbot\n`)
  mkdirSync(join(proj, escapeCwd(src)))
  writeFileSync(join(proj, escapeCwd(src), 's1.jsonl'), '{}\n')
  calls = []
  running = true
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const opts = (extra: Partial<AgentMoveOpts> = {}): AgentMoveOpts => ({
  envPath, name: 'helperbot', brain, projectsRoot: proj,
  userHome: join(root, 'user'), harness: 'claude-code', stayedStopped: async () => true,
  hasSession: async () => running,
  stop: async () => { calls.push('stop'); running = false },
  start: async () => { calls.push('start'); running = true; return ['started'] },
  ...extra,
})
const target = () => join(brain, 'helperbot')

describe('agent move', () => {
  test('moves the folder, BOT_DIR and the session history; stops then starts', async () => {
    const lines = await moveAgentTo(opts())
    expect(readFileSync(join(target(), 'memory', 'a.md'), 'utf8')).toBe('note\n')
    expect(existsSync(src)).toBe(false)
    expect(readFileSync(envPath, 'utf8')).toContain(`BOT_DIR=${target()}`)
    expect(readFileSync(envPath, 'utf8')).toContain('BOT_NAME=helperbot')
    expect(existsSync(join(proj, escapeCwd(src)))).toBe(false)
    expect(existsSync(join(proj, escapeCwd(realpathSync(target())), 's1.jsonl'))).toBe(true)
    expect(calls).toEqual(['stop', 'start'])
    expect(lines.join('\n')).toContain('session history moved')
  })

  test('--dry-run changes nothing and says what it would do', async () => {
    const lines = await moveAgentTo(opts({ dry: true }))
    expect(existsSync(src)).toBe(true)
    expect(existsSync(target())).toBe(false)
    expect(readFileSync(envPath, 'utf8')).toContain(`BOT_DIR=${src}`)
    expect(calls).toEqual([])
    expect(lines.every(l => l.startsWith('would '))).toBe(true)
  })

  test('refuses an existing target and a link as the source', async () => {
    mkdirSync(target())
    await expect(moveAgentTo(opts())).rejects.toThrow(/already exists/)
    expect(calls).toEqual([])
    rmSync(target(), { recursive: true })
    const real = join(root, 'real')
    mkdirSync(real)
    const link = join(root, 'link')
    symlinkSync(real, link)
    writeFileSync(envPath, `BOT_DIR=${link}\n`)
    await expect(moveAgentTo(opts())).rejects.toThrow(/is a link/)
    expect(existsSync(real)).toBe(true)
  })

  test('a stopped agent stays stopped', async () => {
    running = false
    await moveAgentTo(opts())
    expect(calls).toEqual([])
    expect(existsSync(target())).toBe(true)
  })

  test('another disk: copied, checked, original removed', async () => {
    const exdev = async () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) }
    await moveAgentTo(opts({ renameFolder: exdev }))
    expect(readFileSync(join(target(), 'memory', 'a.md'), 'utf8')).toBe('note\n')
    expect(existsSync(src)).toBe(false)
  })

  test('a failure after the folder moved puts it back and restarts it', async () => {
    chmodSync(join(root, 'bots'), 0o500) // the declaration cannot be rewritten
    try {
      await expect(moveAgentTo(opts())).rejects.toThrow(MoveError)
    } finally { chmodSync(join(root, 'bots'), 0o700) }
    expect(existsSync(join(src, 'AGENTS.md'))).toBe(true)
    expect(existsSync(target())).toBe(false)
    expect(readFileSync(envPath, 'utf8')).toContain(`BOT_DIR=${src}`)
    expect(calls).toEqual(['stop', 'start'])
  })

  test('sessions already at the new name are left alone and said so', async () => {
    mkdirSync(join(proj, escapeCwd(join(realpathSync(brain), 'helperbot'))))
    const lines = await moveAgentTo(opts())
    expect(lines.join('\n')).toContain('two places')
    expect(existsSync(join(proj, escapeCwd(src)))).toBe(true)
  })
})

const tomlAt = (...p: string[]) => join(root, 'user', ...p)
const write = (p: string, t: string) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t) }

describe('agent move: the rest of what is keyed by the path', () => {
  test('sessions come from the agent\'s own config dir, never the caller\'s', async () => {
    const decoy = join(root, 'caller-config')
    mkdirSync(join(decoy, 'projects', escapeCwd(src)), { recursive: true })
    const saved = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = decoy
    try { await moveAgentTo(opts()) } finally { if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved }
    expect(existsSync(join(decoy, 'projects', escapeCwd(src)))).toBe(true) // untouched
    expect(existsSync(join(proj, escapeCwd(realpathSync(target())))) ).toBe(true)
  })

  test('a launchd plist whose WorkingDirectory is the old folder is rewritten, and restored on rollback', async () => {
    const plist = join(root, 'agent.plist')
    const body = `<plist><dict><key>WorkingDirectory</key><string>${src}</string></dict></plist>`
    writeFileSync(plist, body)
    await moveAgentTo(opts({ serviceFiles: async () => [plist] }))
    expect(readFileSync(plist, 'utf8')).toContain(`<string>${target()}</string>`)
    // rollback: a later step fails (Antigravity trust), the plist is back as it was
    rmSync(target(), { recursive: true }); mkdirSync(src, { recursive: true }); writeFileSync(plist, body)
    writeFileSync(envPath, `BOT_DIR=${src}\n`)
    mkdirSync(join(proj, escapeCwd(src)), { recursive: true })
    await expect(moveAgentTo(opts({ harness: 'antigravity', serviceFiles: async () => [plist], trustAgy: async () => { throw new Error('nope') } }))).rejects.toThrow(/put back/)
    expect(readFileSync(plist, 'utf8')).toBe(body)
    expect(existsSync(src)).toBe(true)
  })

  test('Codex: trust level copied from the old entry; old entry stays', async () => {
    write(tomlAt('.codex', 'config.toml'), `[projects.${JSON.stringify(src)}]\ntrust_level = "trusted"\n`)
    const lines = await moveAgentTo(opts({ harness: 'codex' }))
    const toml = readFileSync(tomlAt('.codex', 'config.toml'), 'utf8')
    expect(toml).toContain(`[projects.${JSON.stringify(realpathSync(target()))}]\ntrust_level = "trusted"`)
    expect(toml).toContain(`[projects.${JSON.stringify(src)}]`)
    expect(lines.join('\n')).toContain('resume history stays')
  })

  test('Grok: trusted folder added, session folder renamed', async () => {
    write(tomlAt('.grok', 'trusted_folders.toml'), `[folders.${JSON.stringify(src)}]\ntrusted = true\ndecided_at = 1\n`)
    mkdirSync(tomlAt('.grok', 'sessions', encodeURIComponent(src)), { recursive: true })
    await moveAgentTo(opts({ harness: 'grok' }))
    expect(readFileSync(tomlAt('.grok', 'trusted_folders.toml'), 'utf8')).toContain(`[folders.${JSON.stringify(realpathSync(target()))}]\ntrusted = true`)
    expect(existsSync(tomlAt('.grok', 'sessions', encodeURIComponent(realpathSync(target()))))).toBe(true)
    expect(existsSync(tomlAt('.grok', 'sessions', encodeURIComponent(src)))).toBe(false)
  })

  test('Antigravity: trusts the new folder', async () => {
    const seen: string[] = []
    await moveAgentTo(opts({ harness: 'antigravity', trustAgy: async (_h, d) => { seen.push(d) } }))
    expect(seen).toEqual([target()])
  })

  test('Codex or Grok into a git repo: refused unless --trust-repo-root; Claude Code gets the warning and the ignore lines', async () => {
    mkdirSync(join(brain, '.git'))
    await expect(moveAgentTo(opts({ harness: 'codex' }))).rejects.toThrow(/trust-repo-root/)
    expect(existsSync(src)).toBe(true)
    mkdirSync(join(src, '.codex'))
    const printed = (await moveAgentTo(opts({ dry: true }))).join('\n')
    expect(printed).toContain('auto-memory')
    expect(printed).toContain('/helperbot/.codex')
    expect(existsSync(join(brain, '.gitignore'))).toBe(false)
    await moveAgentTo(opts({ gitignore: true }))
    expect(readFileSync(join(brain, '.gitignore'), 'utf8')).toContain('/helperbot/.codex')
  })

  test('refuses a source that is its own git repo and a target inside the source', async () => {
    mkdirSync(join(src, '.git'))
    await expect(moveAgentTo(opts())).rejects.toThrow(/git repository of its own/)
    rmSync(join(src, '.git'), { recursive: true })
    await expect(moveAgentTo(opts({ to: join(src, 'sub') }))).rejects.toThrow(/inside its current one/)
    await expect(moveAgentTo(opts({ to: src + '-copy' }))).resolves.toBeDefined() // a sibling with the same prefix is not "inside"
  })

  test('removes a dangling legacy bots/<id> link that pointed at the old folder', async () => {
    mkdirSync(join(brain, 'bots'), { recursive: true })
    symlinkSync(src, join(brain, 'bots', 'bot_x'))
    await moveAgentTo(opts())
    expect(lstatSync(join(brain, 'bots', 'bot_x'), { throwIfNoEntry: false })).toBeUndefined()
  })

  test('EXDEV then a later failure: the folder is put back whole', async () => {
    const exdev = async () => { throw Object.assign(new Error('x'), { code: 'EXDEV' }) }
    await expect(moveAgentTo(opts({ renameFolder: exdev, harness: 'antigravity', trustAgy: async () => { throw new Error('nope') } }))).rejects.toThrow(MoveError)
    expect(readFileSync(join(src, 'memory', 'a.md'), 'utf8')).toBe('note\n')
    expect(existsSync(target())).toBe(false)
    expect(readFileSync(envPath, 'utf8')).toContain(`BOT_DIR=${src}`)
  })

  test('the lock is held from stop to start; a service starting it again aborts with nothing moved', async () => {
    const order: string[] = []
    await moveAgentTo(opts({
      lock: async fn => { order.push('lock'); try { return await fn() } finally { order.push('unlock') } },
      stop: async () => { order.push('stop'); running = false },
      start: async () => { order.push('start'); return [] },
    }))
    expect(order).toEqual(['lock', 'stop', 'start', 'unlock'])
    rmSync(target(), { recursive: true }); mkdirSync(src); writeFileSync(envPath, `BOT_DIR=${src}\n`); running = true
    await expect(moveAgentTo(opts({ stayedStopped: async () => false }))).rejects.toThrow(/started it again/)
    expect(existsSync(src)).toBe(true)
  })

  test('a start failure keeps the printed lines in the error', async () => {
    await expect(moveAgentTo(opts({ start: async () => { throw new Error('boom') } }))).rejects.toThrow(/folder renamed[\s\S]*did not start \(boom\)/)
  })
})

describe('brain folder count', () => {
  test('agents that sit directly in the brain folder are counted, once', () => {
    const home = join(root, 'home')
    mkdirSync(join(home, 'bots'), { recursive: true })
    writeFileSync(join(home, 'config'), `BRAIN_ROOT=${brain}\n`)
    for (const n of ['helperbot', 'otherbot']) {
      mkdirSync(join(brain, n), { recursive: true })
      writeFileSync(join(home, 'bots', `${n}.env`), `BOT_DIR=${join(brain, n)}\n`)
    }
    mkdirSync(join(brain, 'agents', 'agent_' + 'a'.repeat(32)), { recursive: true }) // one in agents/ too
    // a symlinked brain path resolves to the same folders
    const via = join(root, 'via')
    symlinkSync(brain, via)
    writeFileSync(join(home, 'bots', 'thirdbot.env'), `BOT_DIR=${join(via, 'helperbot')}\n`)
    const info = describeBrainFolder(home, {}, join(root, 'user'))
    expect(info.contents.bots).toBe(3)
    expect(info.homes.reduce((n, h) => n + h.count, 0)).toBe(3)
  })
})
