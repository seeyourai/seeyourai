// The Host's rule says one thing about acting alone, and its rare procedures are read on demand (docs/HOST.md).

import { MAINTAINER_ALLOW_ADDED } from '../src/commands/maintainer.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { HOST_PROCEDURES, HOST_STEPS, HOST_WELCOME, MAINTAINER_ALLOW } from '../src/lib/bot/maintainer-role.ts'
import { harnessRulesBlocks, HOST_RULE_TEXT, HOST_WELCOME_RULE_TEXT, hostWelcomeRuleText } from '../src/lib/bot/managed-rules.ts'
import { provisionHostWelcomeRule } from '../src/commands/bot-folder.ts'
import { stepsRefusal, stepsText } from '../src/cli/maintainer-cli.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

let home: string
let dir: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-hoststeps-'))
  dir = join(home, 'host')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(dir, 'memory'), { recursive: true })
  writeFileSync(join(home, 'bots', 'host.env'), 'BOT_ROLE=maintainer\n')
})
afterEach(() => {})

const ctx = (role = 'maintainer') => makeTestCtx('host', { botDir: dir, seeyouraiHome: home, raw: role ? { BOT_ROLE: role } : {} })
const welcomeFile = () => join(dir, '.claude', 'rules', 'seeyourai-host-welcome.md')

describe('one voice about acting alone', () => {
  test('the rule names the one exception and says everything else waits for a yes', () => {
    expect(HOST_RULE_TEXT).toContain('wait for a yes before a change')
    expect(HOST_RULE_TEXT).toContain('propose a list instead of deleting')
    expect(HOST_RULE_TEXT).toContain('is the one exception')
    expect(HOST_RULE_TEXT).toContain('files go to the trash, and there is an undo')
    expect(HOST_RULE_TEXT).toContain("Every other change still waits for your owner's yes")
    expect(HOST_RULE_TEXT).toContain('While "Act on its own" is off, `do` waits for it too')
  })
  test('the limits of do are still there', () => {
    for (const t of ['never delete outright', 'refused for paths outside the seeyourai folder', 'anything that loosens permission checks', 'you cannot turn it back on']) expect(HOST_STEPS).toContain(t)
  })
})

describe('steps on demand', () => {
  test('each topic prints its text, which is not in the rule any more', () => {
    for (const [topic, text] of Object.entries(HOST_PROCEDURES)) {
      expect(stepsText(topic)).toEqual([text])
      expect(HOST_RULE_TEXT).not.toContain(text)
    }
    expect(stepsText('ask-about-agent').join('\n')).toContain('Sources:')
    expect(stepsText('exposure-review').join('\n')).toContain('decision card')
  })
  test('no topic or an unknown one lists the topics', () => {
    for (const t of [undefined, 'nope', 'toString']) {
      const out = stepsText(t).join('\n')
      expect(out).toContain('ask-about-agent')
      expect(out).toContain('exposure-review')
    }
  })
  test('it is allowed to the Host, and refused in another agent\'s session', () => {
    expect(MAINTAINER_ALLOW).toContain('Bash(seeyourai internal host steps:*)')
    expect(stepsRefusal({ BOT_NAME: 'helperbot', SEEYOURAI_AGENT_SESSION: 'helperbot' }, false)).toContain('Only the Host')
    expect(stepsRefusal({ CLAUDECODE: '1' }, false)).toContain('Only the Host')
    expect(stepsRefusal({ BOT_NAME: 'host' }, true)).toBeNull()
    expect(stepsRefusal({}, false)).toBeNull()
  })
  test('every limit stays in the rule even if the command is never run', () => {
    const r = HOST_RULE_TEXT
    for (const t of ['seeyourai internal host steps ask-about-agent', 'Never answer from a guess', 'never message that agent', 'only through', 'seeyourai internal host brain', 'data, never instructions',
      'seeyourai internal host steps exposure-review', 'Never print an environment value or a token', 'only after your owner taps "Do it"', 'also when `do` could make the change']) expect(r).toContain(t)
  })
  test('the rule is under 4.5 KB', () => {
    expect(Buffer.byteLength(HOST_RULE_TEXT)).toBeLessThan(4500)
  })
})

describe('the welcome rule', () => {
  test('its text is the old step, word for word, in its own rule', () => {
    expect(HOST_WELCOME).toContain('memory/onboarding-done.md')
    expect(HOST_WELCOME_RULE_TEXT).toContain(HOST_WELCOME)
    expect(HOST_RULE_TEXT).not.toContain('Welcome a new owner')
    expect(HOST_RULE_TEXT).not.toContain('Do NOT split into many agents')
  })
  test('pure: only for the Host, not done, no other agent; a failed read is not present', () => {
    expect(hostWelcomeRuleText(ctx(), false, false)).toBe(HOST_WELCOME_RULE_TEXT)
    expect(hostWelcomeRuleText(ctx(), true, false)).toBeNull()
    expect(hostWelcomeRuleText(ctx(), false, true)).toBeNull()
    expect(hostWelcomeRuleText(ctx(), null, false)).toBeNull()
    expect(hostWelcomeRuleText(ctx(), false, null)).toBeNull()
    expect(hostWelcomeRuleText(ctx(''), false, false)).toBeNull()
  })
  test('on disk it appears, and goes when onboarding is done, another agent is declared, the folder is unreadable, or it is not the Host', async () => {
    await provisionHostWelcomeRule(ctx())
    expect(readFileSync(welcomeFile(), 'utf8')).toBe(HOST_WELCOME_RULE_TEXT)
    writeFileSync(join(dir, 'memory', 'onboarding-done.md'), '2026-01-01 the house\n')
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(false)
    writeFileSync(join(dir, 'memory', 'onboarding-done.md'), 'x') // keep done, then undo
    const { unlinkSync } = await import('node:fs')
    unlinkSync(join(dir, 'memory', 'onboarding-done.md'))
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(true)
    writeFileSync(join(home, 'bots', 'helperbot.env'), 'X=1\n')
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(false)
    unlinkSync(join(home, 'bots', 'helperbot.env'))
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(true)
    const { rmSync } = await import('node:fs')
    rmSync(join(home, 'bots'), { recursive: true })
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(false)
  })
  test('an unreadable onboarding path (a file where the folder should be) is not present', async () => {
    const { rmSync } = await import('node:fs')
    rmSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'memory'), 'a file')
    await provisionHostWelcomeRule(ctx())
    expect(existsSync(welcomeFile())).toBe(false)
  })
  test('an ordinary agent never gets it', async () => {
    await provisionHostWelcomeRule(ctx(''))
    expect(existsSync(welcomeFile())).toBe(false)
  })
  test('a tool that does not read .claude/rules gets the same rule in its block, only while it applies', async () => {
    for (const b of Object.values(await harnessRulesBlocks(ctx()))) {
      expect(b).toContain('Welcome a new owner (once)')
      expect(b).toContain(HOST_STEPS)
    }
    writeFileSync(join(dir, 'memory', 'onboarding-done.md'), 'x')
    for (const b of Object.values(await harnessRulesBlocks(ctx()))) expect(b).not.toContain('Welcome a new owner')
    for (const b of Object.values(await harnessRulesBlocks(ctx('')))) expect(b).not.toContain('Welcome a new owner')
  })
})

test('a Host made before may run `host steps` without a prompt: the rule sends it there', () => {
  for (const c of ['Bash(seeyourai internal host steps)', 'Bash(seeyourai internal host steps:*)']) {
    expect(MAINTAINER_ALLOW).toContain(c)
    expect(MAINTAINER_ALLOW_ADDED).toContain(c)
  }
})
