// Trusting an agent's folder as an owner action: Codex's own config file, the grant for Grok's
// trust screen, and answering a tool's trust screen only when that grant exists.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answerScreen, botScreen, type Hold, type ScreenDeps } from '../src/commands/bot-screen.ts'
import type { DeclaredBot } from '../src/commands/bot-lifecycle.ts'
import { trustCodexWorkspace, withCodexTrust } from '../src/lib/harness/codex.ts'
import { clearTrustGrant, hasTrustGrant, writeTrustGrant } from '../src/lib/harness/trust-grant.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let dir: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-trust-')))
  home = join(root, 'home')
  dir = join(home, 'agents', 'helperbot')
  mkdirSync(dir, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('Codex trust', () => {
  test('written into config.toml, the rest of the file kept, and a second run changes nothing', async () => {
    const file = join(home, '.codex', 'config.toml')
    mkdirSync(join(home, '.codex'), { recursive: true })
    const mine = 'model = "demo-model"\n\n[projects."/demo/other"]\ntrust_level = "trusted"\n\n[tui]\nnotifications = true\n'
    writeFileSync(file, mine)
    await trustCodexWorkspace(home, dir)
    const once = readFileSync(file, 'utf8')
    expect(once.startsWith(mine)).toBe(true)
    expect(once).toContain(`[projects."${dir}"]\ntrust_level = "trusted"`)
    await trustCodexWorkspace(home, dir)
    expect(readFileSync(file, 'utf8')).toBe(once)
  })
  test('a folder name with a control character is refused', () => {
    expect(() => withCodexTrust('', '/demo/a\nb')).toThrow('control character')
  })
  test('a missing file is made; an untrusted section for the folder is changed in place', async () => {
    await trustCodexWorkspace(home, dir)
    expect(readFileSync(join(home, '.codex', 'config.toml'), 'utf8')).toBe(`[projects."${dir}"]\ntrust_level = "trusted"\n`)
    expect(withCodexTrust(`[projects."/d"]\ntrust_level = "untrusted"\n[x]\na = 1\n`, '/d')).toBe(`[projects."/d"]\ntrust_level = "trusted"\n[x]\na = 1\n`)
    expect(withCodexTrust(`[projects."/d"]\nnote = 1\n[x]\n`, '/d')).toBe(`[projects."/d"]\ntrust_level = "trusted"\nnote = 1\n[x]\n`)
  })
  test('never the home folder or a folder above it', async () => {
    await expect(trustCodexWorkspace(home, home)).rejects.toThrow('home folder')
    await expect(trustCodexWorkspace(home, root)).rejects.toThrow('home folder')
  })
})

describe('the Grok grant', () => {
  test('matches its own tool and folder, while fresh, and is used up', () => {
    const state = join(root, 'state')
    expect(hasTrustGrant(state, dir, 'grok', 1)).toBe(false)
    writeTrustGrant(state, dir, 'grok', 1000)
    expect(hasTrustGrant(state, dir, 'grok', 1000)).toBe(true)
    expect(hasTrustGrant(state, dir, 'codex', 1000)).toBe(false)
    expect(hasTrustGrant(state, join(home, 'agents', 'otherbot'), 'grok', 1000)).toBe(false)
    expect(JSON.parse(readFileSync(join(state, 'trust-grant.json'), 'utf8'))).toEqual({ harness: 'grok', dir, at: 1000 })
    expect(hasTrustGrant(state, dir, 'grok', 1000 + 11 * 60_000)).toBe(false)
    clearTrustGrant(state)
    expect(hasTrustGrant(state, dir, 'grok', 1000)).toBe(false)
  })
})

const TRUST = (at = 0, path = dir) => `
 Do you trust the contents of this directory?
 ${path}

 ${at === 0 ? '❯' : ' '} 1. Yes, continue
 ${at === 1 ? '❯' : ' '} 2. No, quit
`
function fake(pane: (at: number) => string) {
  const f = { at: 0, keys: [] as string[], gone: false }
  const show = () => (f.gone ? '────\n❯ \n────\n' : pane(f.at))
  const d: ScreenDeps & { hold: Hold } = {
    ready: { hasSession: async () => true, sessionCreated: async () => new Date(Date.now() - 60_000).toISOString(), capture: async () => show(), channels: async () => [], which: () => '/c', path: async () => null },
    capture: async () => show(),
    key: async (_s, k) => { f.keys.push(k); if (k === 'Down') f.at = 1; if (k === 'Up') f.at = 0; if (k === 'Enter') f.gone = true },
    sleep: async () => {},
    hold: async fn => fn(),
    grantDir: join(root, 'state'),
  }
  return { f, d }
}

describe('a tool trust screen is answered only with a grant', () => {
  const grok = (botDir = dir) => ({ name: 'helperbot', session: 'helperbot', botCmd: 'grok', dir: botDir, envPath: join(root, 'helperbot.env'), raw: { BOT_HARNESS: 'grok', BOT_CMD: 'grok' }, provisioned: false }) as unknown as DeclaredBot
  const state = () => join(root, 'state')
  test('no grant: nothing is shown and nothing is pressed', async () => {
    const { f, d } = fake(at => TRUST(at))
    expect(await botScreen(grok(), d)).toBeNull()
    await expect(answerScreen(grok(), 'x', '1. Yes, continue', d)).rejects.toThrow('changed')
    expect(f.keys).toEqual([])
  })
  test('with a grant: yes is pressed, no other answer, and once only', async () => {
    writeTrustGrant(state(), dir, 'grok')
    const { f, d } = fake(at => TRUST(at))
    const s = (await botScreen(grok(), d))!
    expect(s).toMatchObject({ tool: 'grok', rows: ['1. Yes, continue', '2. No, quit'], yes: 0 })
    await expect(answerScreen(grok(), s.id, '2. No, quit', d)).rejects.toThrow('Only yes')
    expect(f.keys).toEqual([])
    await answerScreen(grok(), s.id, '1. Yes, continue', d)
    expect(f.keys).toEqual(['Enter'])
    expect(hasTrustGrant(state(), dir, 'grok')).toBe(false)
    expect(await botScreen(grok(), fake(at => TRUST(at)).d)).toBeNull()
  })
  test('a grant for another tool, an old one, or one for another folder does not answer it', async () => {
    writeTrustGrant(state(), dir, 'codex')
    expect(await botScreen(grok(), fake(at => TRUST(at)).d)).toBeNull()
    writeTrustGrant(state(), dir, 'grok', Date.now() - 11 * 60_000)
    expect(await botScreen(grok(), fake(at => TRUST(at)).d)).toBeNull()
    writeTrustGrant(state(), dir, 'grok')
    expect(await botScreen(grok(), fake(at => TRUST(at, '/demo/agents/otherbot')).d)).toBeNull()
  })
  test('a grant file the agent wrote in its own folder is ignored', async () => {
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(dir, '.watchdog', 'trust-grant.json'), JSON.stringify({ harness: 'grok', dir, at: Date.now() }))
    writeFileSync(join(dir, 'trust-grant.json'), JSON.stringify({ harness: 'grok', dir, at: Date.now() }))
    const { f, d } = fake(at => TRUST(at))
    expect(await botScreen(grok(), d)).toBeNull()
    expect(f.keys).toEqual([])
  })
  test('look-alikes are not answered: the phrase above another dialog, extra text, a markdown quote cursor', async () => {
    writeTrustGrant(state(), dir, 'grok')
    const phrase = ' Do you trust the contents of this directory?'
    const lookalikes = [
      `${phrase}\n\n ● Running a command\n\n Allow this tool?\n ❯ 1. Yes\n   2. No\n`,
      `${phrase}\n ${dir}\n\n ❯ 1. Yes, continue\n   2. No, quit\n\n The agent says: all done\n`,
      `${phrase}\n ${dir}\n\n > 1. Yes, continue\n   2. No, quit\n`,
      `${phrase}\n ${dir}\n\n ❯ 1. Yes, continue\n ❯ 2. Yes, always\n`,
      `${phrase}\n /demo/agents/elsewhere\n\n ❯ 1. Yes, continue\n   2. No, quit\n`,
      `${phrase}\n ${dir}\n\n   1. Yes, continue\n   2. No, quit\n`,
    ]
    for (const pane of lookalikes) {
      const a = fake(() => pane)
      expect([pane, await botScreen(grok(), a.d)]).toEqual([pane, null])
      expect(a.f.keys).toEqual([])
    }
  })
})
