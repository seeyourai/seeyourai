// Nothing is written through a linked `.claude` or `.codex` folder, or a linked file in one (lib/core/linked-path.ts):
// at an agent's start and when a folder is linked. All names are invented (helperbot).

import { describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { provisionAboutYou, provisionAgentFolder, provisionMcpApproval, provisionSafetyRule, provisionTelegramInstructions, provisionTelegramPluginOff } from '../src/commands/bot-folder.ts'
import { ensureOwnServersApproved } from '../src/channels/json-approval.ts'
import { CODEX_CONFIG_FILE, CODEX_HOOKS_FILE } from '../src/harness/codex/program.ts'
import { provisionCodexFolder } from '../src/harness/codex/run.ts'
import { addStewardSpellings } from '../src/host/launch-file.ts'
import { launchOrWait } from '../src/session/watchdog.ts'
import { channel } from '../src/channels/index.ts'
import { placeBot } from '../src/new-agent/ollama.ts'
import { harnessOf } from '../src/harness/which.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

/** An agent folder and another folder of someone's own, with files that must not change. */
function setup() {
  const root = realpathSync(mkdtempSync('/tmp/syai-linked-'))
  const botDir = join(root, 'helperbot')
  const theirs = join(root, 'theirs')
  mkdirSync(botDir)
  mkdirSync(theirs)
  for (const name of ['config.toml', 'hooks.json', 'settings.json', 'settings.local.json']) writeFileSync(join(theirs, name), '{}\n')
  const ctx = makeTestCtx('helperbot', { botDir, seeyouraiHome: join(root, 'home'), harnessDir: process.cwd(), stateDir: join(botDir, '.watchdog'), logFile: join(botDir, '.watchdog', 'harness.log') })
  const logs: string[] = []
  return { root, botDir, theirs, ctx, logs, log: async (m: string) => { logs.push(m) } }
}

/** Every file under a folder, as path -> text (links by name only). */
function snapshot(dir: string): Record<string, string> {
  const s: Record<string, string> = {}
  for (const rel of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
    const p = join(dir, rel)
    s[relative(dir, p)] = lstatSync(p).isSymbolicLink() ? 'link' : statSync(p).isDirectory() ? 'folder' : readFileSync(p, 'utf8')
  }
  return s
}

describe('a Claude Code agent', () => {
  for (const [what, make] of [
    ['.claude folder', (botDir: string, theirs: string) => symlinkSync(theirs, join(botDir, '.claude'))],
    ['settings.local.json', (botDir: string, theirs: string) => { mkdirSync(join(botDir, '.claude')); symlinkSync(join(theirs, 'settings.local.json'), join(botDir, '.claude', 'settings.local.json')) }],
  ] as const) {
    test(`with a linked ${what} is not started, and nothing is written through it`, async () => {
      const s = setup()
      make(s.botDir, s.theirs)
      const before = snapshot(s.theirs)
      await expect(provisionAgentFolder(s.ctx, s.log)).rejects.toThrow(/is a link.*not started/)
      expect(snapshot(s.theirs)).toEqual(before)
    })
  }

  test('with a linked .claude, the other writers at a start write nothing through it', async () => {
    const s = setup()
    symlinkSync(s.theirs, join(s.botDir, '.claude'))
    writeFileSync(join(s.botDir, '.mcp.json'), JSON.stringify({ mcpServers: { mail: channel('mail').spec(process.cwd()) } }))
    const before = snapshot(s.theirs)
    const ctx = { ...s.ctx, botCmd: 'claude --dangerously-load-development-channels server:telegram server:mail' }
    await provisionMcpApproval(ctx)
    await ensureOwnServersApproved(ctx.botDir, ctx.botCmd, { gitRoot: null }, s.log)
    await provisionTelegramPluginOff(ctx, s.log)
    await provisionTelegramInstructions(ctx)
    await provisionSafetyRule(ctx)
    await provisionAboutYou(ctx, s.log)
    writeFileSync(join(s.theirs, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(seeyourai maintainer do:*)'] } }))
    before['settings.json'] = readFileSync(join(s.theirs, 'settings.json'), 'utf8')
    addStewardSpellings(s.botDir)
    expect(snapshot(s.theirs)).toEqual(before)
  })

  test('a locked-down agent reads no project settings, so it starts, is told about the link, and nothing is written', async () => {
    const s = setup()
    symlinkSync(s.theirs, join(s.botDir, '.claude'))
    const before = snapshot(s.theirs)
    await provisionAgentFolder({ ...s.ctx, restricted: true }, s.log)
    expect(s.logs.filter(l => l.includes(`${join(s.botDir, '.claude')} is a link`))).toHaveLength(1)
    expect(snapshot(s.theirs)).toEqual(before)
  })

  for (const rel of ['rules', 'skills', '.gitignore']) {
    test(`with a linked .claude/${rel} starts, says so in one line, and writes nothing through it`, async () => {
      const s = setup()
      mkdirSync(join(s.botDir, '.claude'))
      const target = rel === '.gitignore' ? join(s.theirs, 'hooks.json') : s.theirs
      symlinkSync(target, join(s.botDir, '.claude', rel))
      const before = snapshot(s.theirs)
      await provisionAgentFolder(s.ctx, s.log)
      await provisionSafetyRule(s.ctx)
      expect(snapshot(s.theirs)).toEqual(before)
      expect(existsSync(join(s.botDir, '.claude', 'settings.local.json'))).toBe(true)
      expect(s.logs.filter(l => l.includes(`${join(s.botDir, '.claude', rel)} is a link`))).toHaveLength(1)
    })
  }

  test('a rejection is not undone through the git root\'s linked .claude', async () => {
    const s = setup()
    const repo = join(s.root, 'repo')
    const botDir = join(repo, 'helperbot')
    mkdirSync(botDir, { recursive: true })
    symlinkSync(s.theirs, join(repo, '.claude'))
    writeFileSync(join(s.theirs, 'settings.local.json'), JSON.stringify({ disabledMcpjsonServers: ['mail'] }))
    writeFileSync(join(botDir, '.mcp.json'), JSON.stringify({ mcpServers: { mail: channel('mail').spec(process.cwd()) } }))
    const before = snapshot(s.theirs)
    await ensureOwnServersApproved(botDir, 'claude --dangerously-load-development-channels server:mail', { gitRoot: repo, userSettings: join(s.root, 'none.json') }, s.log)
    expect(snapshot(s.theirs)).toEqual(before)
    expect(s.logs.filter(l => l.includes(`${join(repo, '.claude')} is a link`))).toHaveLength(1)
  })

  for (const rel of ['.agents', '.agents/skills']) {
    for (const what of ['not made yet', 'seeyourai\'s own link']) {
      test(`with a linked ${rel} and .claude/skills ${what}, no skill is written through it`, async () => {
        const s = setup()
        mkdirSync(join(s.botDir, rel, '..'), { recursive: true })
        symlinkSync(s.theirs, join(s.botDir, rel))
        if (what !== 'not made yet') {
          mkdirSync(join(s.botDir, '.claude'))
          symlinkSync(join('..', '.agents', 'skills'), join(s.botDir, '.claude', 'skills'))
        }
        const before = snapshot(s.theirs)
        await provisionAgentFolder(s.ctx, s.log)
        expect(snapshot(s.theirs)).toEqual(before)
        expect(s.logs.filter(l => l.includes(`${join(s.botDir, rel)} is a link`))).toHaveLength(1)
      })
    }
  }

  test('a real .claude/skills with .agents/skills linked to it is used as it is', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, '.claude', 'skills'), { recursive: true })
    mkdirSync(join(s.botDir, '.agents'))
    symlinkSync(join('..', '.claude', 'skills'), join(s.botDir, '.agents', 'skills'))
    await provisionAgentFolder(s.ctx, s.log)
    expect(existsSync(join(s.botDir, '.claude', 'skills', 'seeyourai', 'SKILL.md'))).toBe(true)
    expect(s.logs.filter(l => l.includes('is a link'))).toEqual([])
  })

  test('a .claude that links to a folder inside the agent\'s own folder works', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, 'cfg'))
    symlinkSync('cfg', join(s.botDir, '.claude'))
    await provisionAgentFolder(s.ctx, s.log)
    await provisionSafetyRule(s.ctx)
    expect(existsSync(join(s.botDir, 'cfg', 'settings.local.json'))).toBe(true)
    expect(existsSync(join(s.botDir, 'cfg', 'rules', 'seeyourai-safety.md'))).toBe(true)
    expect(existsSync(join(s.botDir, '.claude', 'skills', 'seeyourai', 'SKILL.md'))).toBe(true)
    expect(s.logs.filter(l => l.includes('is a link'))).toEqual([])
  })

  test('a link inside the folder that leads to a second link out of it is refused', async () => {
    const s = setup()
    symlinkSync(s.theirs, join(s.botDir, 'cfg'))
    symlinkSync('cfg', join(s.botDir, '.claude'))
    const before = snapshot(s.theirs)
    await expect(provisionAgentFolder(s.ctx, s.log)).rejects.toThrow(/is a link.*not started/)
    expect(snapshot(s.theirs)).toEqual(before)
  })

  test('a new agent\'s starter files are not written through a linked .claude, and it is said once', async () => {
    const s = setup()
    symlinkSync(s.theirs, join(s.botDir, '.claude'))
    const before = snapshot(s.theirs)
    const said: string[] = []
    await placeBot({
      botDir: s.botDir, envPath: join(s.root, 'helperbot.env'), env: '', agentsMd: '# helperbot\n',
      files: { '.claude/rules/a.md': 'a\n', '.claude/b.md': 'b\n', 'notes.md': 'n\n' },
      say: l => { said.push(l) }, clone: async () => false, check: () => ({ json: '', changed: false, before: null, said: '' }),
    })
    expect(snapshot(s.theirs)).toEqual(before)
    expect(existsSync(join(s.botDir, 'notes.md'))).toBe(true)
    expect(said.filter(l => l.includes(`${join(s.botDir, '.claude')} is a link`))).toHaveLength(1)
  })

  test('a settings.local.json that is a link is refused also when it stays inside the folder', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, '.claude'))
    writeFileSync(join(s.botDir, 'notes.md'), 'my notes\n')
    symlinkSync(join('..', 'notes.md'), join(s.botDir, '.claude', 'settings.local.json'))
    await expect(provisionAgentFolder(s.ctx, s.log)).rejects.toThrow(/is a link.*not started/)
    expect(readFileSync(join(s.botDir, 'notes.md'), 'utf8')).toBe('my notes\n')
  })

  test('a skills link is judged by where it really leads, not by its text', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, 'a', 'b'), { recursive: true })
    mkdirSync(join(s.theirs, 'skills'))
    symlinkSync(join('a', 'b'), join(s.botDir, '.claude'))
    symlinkSync(s.theirs, join(s.botDir, 'a', '.agents'))
    symlinkSync(join('..', '.agents', 'skills'), join(s.botDir, 'a', 'b', 'skills'))
    const before = snapshot(s.theirs)
    await provisionAgentFolder(s.ctx, s.log)
    expect(snapshot(s.theirs)).toEqual(before)
    expect(s.logs.filter(l => l.includes(`${join(s.botDir, '.claude', 'skills')} is a link`))).toHaveLength(1)
  })

  test('a rule file that is a link inside the folder is left alone and said in one line', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, '.claude', 'rules'), { recursive: true })
    writeFileSync(join(s.botDir, 'mine.md'), 'mine\n')
    const rule = join(s.botDir, '.claude', 'rules', 'seeyourai-safety.md')
    symlinkSync(join('..', '..', 'mine.md'), rule)
    await provisionAgentFolder(s.ctx, s.log)
    await provisionSafetyRule(s.ctx)
    expect(readFileSync(join(s.botDir, 'mine.md'), 'utf8')).toBe('mine\n')
    expect(s.logs.filter(l => l.includes(`${rule} is a link`))).toHaveLength(1)
  })

  test('the owner is told once that a linked .claude/rules keeps the rules out', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, '.claude'))
    symlinkSync(s.theirs, join(s.botDir, '.claude', 'rules'))
    // A linked settings file too, so the launch stops before an agent is started.
    symlinkSync(join(s.theirs, 'settings.local.json'), join(s.botDir, '.claude', 'settings.local.json'))
    const told = new Set<string>()
    const said: string[] = []
    const tell = async (_c: unknown, text: string) => { said.push(text) }
    await launchOrWait(s.ctx, s.log, 0, told, tell, { stale: null } as never)
    await launchOrWait(s.ctx, s.log, 1, told, tell, { stale: null } as never)
    expect(said.filter(t => t.includes(`${join(s.botDir, '.claude', 'rules')} is a link`))).toHaveLength(1)
  })

  test('seeyourai\'s own .claude/skills link, and an agent folder reached through a link, still work', async () => {
    const s = setup()
    const via = join(s.root, 'via')
    symlinkSync(s.botDir, via)
    const ctx = { ...s.ctx, botDir: via }
    await provisionAgentFolder(ctx, s.log)
    await provisionAgentFolder(ctx, s.log)
    expect(lstatSync(join(s.botDir, '.claude', 'skills')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(s.botDir, '.agents', 'skills', 'seeyourai', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(s.botDir, '.claude', 'settings.local.json'))).toBe(true)
    expect(s.logs.filter(l => l.includes('is a link'))).toEqual([])
  })
})

describe('a Codex agent', () => {
  const provision = (s: ReturnType<typeof setup>) => provisionCodexFolder(s.ctx, s.log, { launcher: '/bin/seeyourai' })

  for (const rel of ['.codex', CODEX_CONFIG_FILE, CODEX_HOOKS_FILE]) {
    test(`with a linked ${rel} is not started, and nothing is written through it`, async () => {
      const s = setup()
      if (rel !== '.codex') mkdirSync(join(s.botDir, '.codex'))
      symlinkSync(rel === '.codex' ? s.theirs : join(s.theirs, rel.split('/').at(-1)!), join(s.botDir, rel))
      const before = snapshot(s.theirs)
      await expect(provision(s)).rejects.toThrow(/is a link.*not started/)
      expect(snapshot(s.theirs)).toEqual(before)
    })
  }

  for (const rel of ['.codex/skills', '.codex/skills/seeyourai', '.codex/.gitignore']) {
    test(`with a linked ${rel} starts, says so in one line, and writes and deletes nothing through it`, async () => {
      const s = setup()
      mkdirSync(join(s.botDir, rel, '..'), { recursive: true })
      symlinkSync(rel.endsWith('.gitignore') ? join(s.theirs, 'settings.json') : s.theirs, join(s.botDir, rel))
      const before = snapshot(s.theirs)
      expect(await provision(s)).toContain(CODEX_CONFIG_FILE)
      expect(snapshot(s.theirs)).toEqual(before)
      expect(s.logs.filter(l => l.includes(`${join(s.botDir, rel)} is a link`))).toHaveLength(1)
    })
  }

  test('a .codex/skills linked to the agent\'s own .agents/skills keeps the skills there', async () => {
    const s = setup()
    mkdirSync(join(s.botDir, '.codex'))
    mkdirSync(join(s.botDir, '.agents', 'skills', 'mine'), { recursive: true })
    writeFileSync(join(s.botDir, '.agents', 'skills', 'mine', 'SKILL.md'), 'mine\n')
    symlinkSync(join('..', '.agents', 'skills'), join(s.botDir, '.codex', 'skills'))
    await provision(s)
    expect(readFileSync(join(s.botDir, '.agents', 'skills', 'mine', 'SKILL.md'), 'utf8')).toBe('mine\n')
  })

  test('the watchdog tells the owner once and tries again later, instead of ending', async () => {
    const s = setup()
    symlinkSync(s.theirs, join(s.botDir, '.codex'))
    const ctx = { ...s.ctx, harness: harnessOf({ BOT_HARNESS: 'codex' }).harness.kind, botCmd: 'codex' }
    const told = new Set<string>()
    const said: string[] = []
    const tell = async (_c: unknown, text: string) => { said.push(text) }
    expect(await launchOrWait(ctx, s.log, 0, told, tell, { stale: null } as never)).toBe(false)
    expect(await launchOrWait(ctx, s.log, 1, told, tell, { stale: null } as never)).toBe(false)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain(`${join(s.botDir, '.codex')} is a link`)
  })
})
