// Claude Code's startup questions, answered from the dashboard.

import { describe, expect, test } from 'bun:test'
import { answerScreen, botScreen, type Hold, type ScreenDeps } from '../src/commands/bot-screen.ts'
import type { DeclaredBot } from '../src/commands/bot-lifecycle.ts'
import { parseMenu } from '../src/lib/bot/menu.ts'

const bot = { name: 'scout', session: 'scout', botCmd: 'claude', dir: '/nowhere', envPath: '/nowhere.env', raw: {}, provisioned: false } as DeclaredBot

const BYPASS = (at = 0) => `
────────────────────────────────────────
 WARNING: Claude Code running in Bypass Permissions mode

 In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.
 By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.

 https://code.claude.com/docs/en/security

 ${at === 0 ? '❯' : ' '} No, exit
 ${at === 1 ? '❯' : ' '} Yes, I accept

 Enter to confirm · Esc to cancel
`
const THEME = (at = 0) => `
 Let's get started.

 Choose the text style that looks best with your terminal
 To change this later, run /theme

${['1. Auto (match terminal)', '2. Dark mode', '3. Light mode'].map((r, i) => ` ${i === at ? '❯' : ' '} ${r}`).join('\n')}

 ╌╌╌╌
`
const NOTES = `
 Security notes:

  1. Claude can make mistakes.
     You're responsible for Claude's actions.

 Press Enter to continue…
`

const PERMISSION = (cmd: string, above = '') => `${above}
────────────────────────────────────────
 Bash command

   ${cmd}

 Do you want to proceed?
 ❯ 1. Yes
   2. No

 Esc to cancel · Tab to amend
`
const COMPUTER = `
 Claude wants to control your computer: allow Finder?
 ❯ 1. Allow
   2. Deny

 Enter to confirm · Esc to cancel
`
const TRUST = `
 Accessing workspace:

 /home/me/scout

 Quick safety check: Is this a project you created or one you trust?

 ❯ 1. Yes, I trust this folder
   2. No, exit

 Enter to confirm · Esc to cancel
`
const DEV = ' WARNING: Loading development channels\n ❯ 1. I am using this for local development\n   2. Exit\n Enter to confirm · Esc to cancel\n'
const MCP = ' New MCP server found in .mcp.json: web\n\n ❯ 1. Use this MCP server\n   2. Use this and all future MCP servers in this project\n   3. Continue without using this MCP server\n\n Enter to confirm · Esc to cancel\n'

/** A screen with a cursor that keys move, `lag` looks after the key. */
function fake(draw: (at: number) => string, o: { at?: number; rows?: number; sticky?: boolean; lag?: number; after?: string; during?: (n: number) => string | null } = {}) {
  const f = { at: o.at ?? 0, shown: o.at ?? 0, keys: [] as string[], reads: 0, due: -1, gone: false }
  const pane = () => o.during?.(f.reads) ?? (f.gone ? o.after ?? '────\n❯ \n────\n' : draw(f.shown))
  let held = false
  const d: ScreenDeps & { hold: Hold } = {
    ready: { hasSession: async () => true, sessionCreated: async () => new Date(Date.now() - 60_000).toISOString(), capture: async () => pane(), channels: async () => [], which: () => '/c', path: async () => null },
    capture: async () => { f.reads++; if (f.due >= 0 && f.reads > f.due) { f.shown = f.at; if (f.keys.at(-1) === 'Enter') f.gone = true } return pane() },
    key: async (_s, k) => {
      f.keys.push(k)
      if (!o.sticky && k === 'Down') f.at = Math.min(f.at + 1, (o.rows ?? 2) - 1)
      if (!o.sticky && k === 'Up') f.at = Math.max(f.at - 1, 0)
      if (!o.sticky || k === 'Enter') f.due = f.reads + (o.lag ?? 0)
    },
    sleep: async () => {},
    hold: async fn => { if (held) return null; held = true; try { return await fn() } finally { held = false } },
  }
  return { f, d }
}

describe('menus', () => {
  test('rows and cursor, numbered or not', () => {
    expect(parseMenu(BYPASS())).toEqual({ rows: ['No, exit', 'Yes, I accept'], at: 0 })
    expect(parseMenu(BYPASS(1))).toEqual({ rows: ['No, exit', 'Yes, I accept'], at: 1 })
    expect(parseMenu(THEME(2))).toEqual({ rows: ['1. Auto (match terminal)', '2. Dark mode', '3. Light mode'], at: 2 })
  })
  test('a description is not a row; an input box or a lone cursor is not a menu', () => {
    expect(parseMenu(' ❯ 1. One\n      about one\n   2. Two\n')).toEqual({ rows: ['1. One', '2. Two'], at: 0 })
    for (const no of ['', 'text', '❯ ', '❯ Try "fix it"\n', '────\n❯ hello\n────\n']) expect([no, parseMenu(no)]).toEqual([no, null])
  })
})

describe('what is shown', () => {
  test('its own words, and its own answers', async () => {
    const { d } = fake(BYPASS)
    const s = (await botScreen(bot, d))!
    expect(s.stuck).toBe('bypass')
    expect(s.text).toContain('you accept all responsibility')
    expect(s.rows).toEqual(['No, exit', 'Yes, I accept'])
    expect((await botScreen(bot, fake(BYPASS, { at: 1 }).d))!.id).toBe(s.id) // the cursor is not the question
    expect((await botScreen(bot, fake(THEME, { rows: 3 }).d))!.id).not.toBe(s.id)
    const moving = (logo: string) => botScreen(bot, fake(() => ` ${logo}${THEME()}`).d)
    expect((await moving('*'))!.id).toBe((await moving('+'))!.id)
    expect((await botScreen(bot, fake(() => BYPASS().replace('Bypass Permissions mode, Claude', 'Bypass Permissions mode, now Claude')).d))!.id).not.toBe(s.id)
    expect(await botScreen(bot, fake(() => NOTES).d)).toMatchObject({ stuck: 'first-run', enter: true })
  })
  test('nothing of a bot that works, or that asks for something else', async () => {
    expect(await botScreen(bot, fake(() => '────\n❯ \n────\n  ? for shortcuts').d)).toBeNull()
    expect(await botScreen(bot, fake(() => ' Select login method:\n ❯ 1. Claude account with subscription\n   2. Console').d)).toBeNull()
    for (const pane of [PERMISSION('ls'), COMPUTER, PERMISSION('ls', BYPASS()), PERMISSION('ls', MCP), PERMISSION('ls', TRUST), PERMISSION('ls', ` Security notes:\n\n Press Enter to continue…`), BYPASS().replace('Yes, I accept', 'Yes, maybe'), PERMISSION('ls', BYPASS()).replace('1. Yes', '1. Yes, I accept')]) {
      const a = fake(() => pane)
      expect([pane, await botScreen(bot, a.d)]).toEqual([pane, null])
      await expect(answerScreen(bot, 'x', '1. Yes', a.d)).rejects.toThrow('changed')
      expect(a.f.keys).toEqual([])
    }
  })
  test('the screen that is judged and the one that is shown are the same kind', async () => {
    for (const [judged, shown] of [[THEME(), THEME().replace('Choose the text style that looks best with your terminal', 'Choose a colour').replace("Let's get started.", '')], [BYPASS(), NOTES], [BYPASS(), 'some text\n'], [THEME(), ' Press Enter to continue…'], [NOTES, 'some text\n']] as const) {
      const a = fake(() => shown)
      expect(await botScreen(bot, { ...a.d, ready: { ...a.d.ready, capture: async () => judged } })).toBeNull()
    }
  })
  test('each startup question has its answers', async () => {
    for (const [pane, stuck, row] of [[TRUST, 'trust', '1. Yes, I trust this folder'], [DEV, 'dev-channels', '2. Exit'], [MCP, 'mcp-approval', '1. Use this MCP server'], [THEME(), 'first-run', '2. Dark mode']] as const) {
      const s = await botScreen(bot, fake(() => pane).d)
      expect(s).toMatchObject({ stuck })
      expect(s!.rows).toContain(row)
    }
  })
})

describe('an answer', () => {
  const answer = async (o: ReturnType<typeof fake>, choice: unknown, id?: string) => answerScreen(bot, id ?? (await botScreen(bot, o.d))!.id, choice, o.d)

  test('the cursor is moved there, then Enter', async () => {
    const a = fake(BYPASS)
    await answer(a, 'Yes, I accept')
    expect(a.f.keys).toEqual(['Down', 'Enter'])
    const b = fake(THEME, { at: 2, rows: 3 })
    await answer(b, '1. Auto (match terminal)')
    expect(b.f.keys).toEqual(['Up', 'Up', 'Enter'])
    const c = fake(() => NOTES)
    await answer(c, 'enter')
    expect(c.f.keys).toEqual(['Enter'])
  })

  test('no key for a question that is not the one that was seen', async () => {
    const a = fake(BYPASS)
    await expect(answer(a, 'Yes, I accept', 'abc')).rejects.toThrow('changed')
    await expect(answer(a, 'Yes, I accept', undefined as never)).resolves.toBeUndefined()
    const b = fake(THEME, { rows: 3 })
    await expect(answerScreen(bot, undefined, '2. Dark mode', b.d)).rejects.toThrow('changed')
    expect(b.f.keys).toEqual([])
  })

  test('only its own answers', async () => {
    const a = fake(BYPASS)
    for (const no of ['Yes', '1', 1, 'enter', '', null, 'No, exit\n']) await expect(answer(a, no)).rejects.toThrow()
    expect(a.f.keys).toEqual([])
  })

  test('a cursor that does not move: one key, no Enter', async () => {
    const a = fake(BYPASS, { sticky: true })
    await expect(answer(a, 'Yes, I accept')).rejects.toThrow('did not move')
    expect(a.f.keys).toEqual(['Down'])
  })

  test('a cursor that moves late is waited for; no second key while it has not', async () => {
    const a = fake(THEME, { rows: 3, lag: 6 })
    await answer(a, '3. Light mode')
    expect(a.f.keys).toEqual(['Down', 'Down', 'Enter'])
    const b = fake(THEME, { rows: 3, lag: 50 })
    await expect(answer(b, '3. Light mode')).rejects.toThrow('did not move')
    expect(b.f.keys).toEqual(['Down'])
  })

  test('a cursor that jumps, or does not stay: no Enter', async () => {
    const a = fake(THEME, { rows: 3, during: n => (n >= 4 ? THEME(2) : null) })
    await expect(answer(a, '2. Dark mode')).rejects.toThrow('did not move')
    expect(a.f.keys).toEqual(['Down'])
    // Read 4 = after the key, 5 = the last look before Enter.
    const b = fake(THEME, { rows: 3, during: n => (n === 5 ? THEME(0) : null) })
    await expect(answer(b, '2. Dark mode')).rejects.toThrow('did not stay')
    expect(b.f.keys).toEqual(['Down'])
  })

  test('another question half way, or with the same rows: no Enter', async () => {
    // Read 1 = shown, 2 = answered from, 3 = before the first key, 4 = after it, 5 = before Enter.
    for (const swapped of [THEME(1), BYPASS(1).replace('your approval', 'any approval'), PERMISSION('ls'), ''])
      for (const when of [4, 5]) {
        const a = fake(BYPASS, { during: n => (n >= when ? swapped : null) })
        await expect(answer(a, 'Yes, I accept')).rejects.toThrow('changed')
        expect(a.f.keys).toEqual(['Down'])
      }
    const b = fake(() => NOTES, { during: n => (n >= 4 ? BYPASS() : null) })
    await expect(answer(b, 'enter')).rejects.toThrow('changed')
    expect(b.f.keys).toEqual([])
    const c = fake(THEME, { rows: 3, during: n => (n >= 4 ? THEME(1).replace(/ Let's[^]*theme\n/, ' Choose a colour\n') : null) })
    await expect(answer(c, '2. Dark mode')).rejects.toThrow('changed')
    expect(c.f.keys).toEqual(['Down'])
  })

  test('two people: one set of keys, and the second is told', async () => {
    const a = fake(BYPASS, { lag: 3, after: NOTES })
    const id = (await botScreen(bot, a.d))!.id
    const both = await Promise.allSettled(['Yes, I accept', 'No, exit'].map(c => answerScreen(bot, id, c, a.d)))
    expect(both.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(a.f.keys).toEqual(['Down', 'Enter'])
    // Straight after it: what it read is no longer there.
    await expect(answerScreen(bot, id, 'Yes, I accept', a.d)).rejects.toThrow('changed')
    expect(a.f.keys).toEqual(['Down', 'Enter'])
  })

  test('it is held until the question is gone', async () => {
    const a = fake(BYPASS, { at: 1, lag: 8 })
    await answer(a, 'Yes, I accept')
    expect(a.f.gone).toBe(true)
    const b = fake(BYPASS, { at: 1, lag: 500 })
    await expect(answer(b, 'Yes, I accept')).rejects.toThrow('still on its screen')
    expect(b.f.keys).toEqual(['Enter'])
  })
})
