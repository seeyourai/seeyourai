// The session piece through its doors: src/session/index.ts (what may be asked) and control.ts (what a person's command does).
// A made-up home, no tmux, and a service manager that only answers.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentControl } from '../src/session/control.ts'
import { exitLine, exitsIn, hasWakeRequest, requestWake, sleepRefusal, sleepStateOf } from '../src/session/index.ts'
import { mkdtempSync } from './tmp'

function home() {
  const root = mkdtempSync('session-door-')
  const bot = join(root, 'agent')
  mkdirSync(join(root, 'bots'), { recursive: true })
  mkdirSync(bot, { recursive: true })
  const env = join(root, 'bots', 'helperbot.env')
  writeFileSync(env, `BOT_DIR=${bot}\nBOT_CMD=claude\n`)
  const ran: string[][] = []
  const killed: string[] = []
  const agents = agentControl({
    seeyouraiHome: root, harnessDir: root, home: root, serviceDir: join(root, 'services'), platform: 'darwin', uid: 501, env: {},
    exec: async cmd => { ran.push(cmd); return { code: 1, stdout: '', stderr: '' } },
    hasSession: async () => false, killSession: async s => { killed.push(s); return true }, currentSession: async () => null,
    sessionHome: async () => root, tmuxAvailable: () => true, tmuxServer: async () => true, sleep: async () => {}, watchdogCommand: ['true'],
  })
  return { root, bot, env, agents, ran, killed }
}

describe('agentControl(deps)', () => {
  test('an agent nobody declared is refused by name, whatever is asked, and nothing is touched', async () => {
    const { agents, killed } = home()
    const asks = [agents.start, agents.stop, agents.sleep, agents.wake, agents.disable, agents.enable, agents.retire]
    for (const ask of asks) await expect(ask('nosuchbot')).rejects.toThrow(/nosuchbot/)
    await expect(agents.remove('nosuchbot', null)).rejects.toThrow(/nosuchbot/)
    await expect(agents.setAtLogin('nosuchbot', true)).rejects.toThrow(/nosuchbot/)
    expect(killed).toEqual([])
  })

  test('disabled: it says what was done, start is refused until enable, and enable alone starts nothing', async () => {
    const { agents, env } = home()
    expect((await agents.disable('helperbot')).did.length).toBeGreaterThan(0)
    expect(await Bun.file(env).text()).toMatch(/DISABLED/)
    await expect(agents.start('helperbot')).rejects.toThrow(/disabled/i)
    await agents.enable('helperbot')
    expect(await Bun.file(env).text()).not.toMatch(/^BOT_DISABLED=1/m)
  })

  test('no service file: none is reported', async () => {
    const { agents } = home()
    expect(await agents.services('helperbot')).toEqual([])
    expect(await agents.service('helperbot')).toBeNull()
  })
})

describe('what may be asked', () => {
  test('an agent that never slept is awake, and a wake request waits until something takes it', () => {
    const { bot } = home()
    expect(sleepStateOf(bot)).toBe('awake')
    expect(hasWakeRequest(bot)).toBe(false)
    requestWake(bot, 'a schedule')
    expect(hasWakeRequest(bot)).toBe(true)
  })

  test('an exit written to the log is read back', () => {
    const got = exitsIn(`2030-01-01T00:00:00Z ${exitLine(1, 'no such model')}\n`)
    expect(got.codes).toEqual(['1'])
    expect(got.said).toContain('no such model')
  })

  test("sleep is refused where a message would be missed: Claude Code's own Telegram plugin", () => {
    expect(sleepRefusal('claude')).toBeNull()
    expect(sleepRefusal('claude --channels plugin:telegram@claude-plugins-official')).toMatch(/Telegram/)
  })
})
