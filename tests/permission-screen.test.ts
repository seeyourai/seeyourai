// A relayed prompt answered in the terminal in a way the transcript did not show
// (lib/channels/permission-screen.ts): closed only when the agent's screen POSITIVELY shows no
// question, twice running, and never a prompt younger than the grace or one answered here.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { noQuestionOpen } from '../src/lib/bot/pane-prompt.ts'
import { appendPermissionLine, foldedFile, PERMISSIONS_FILE } from '../src/lib/channels/permission-log.ts'
import { CLEAR_PANE_MS, closeIfScreenClear, PROMPT_GRACE_MS, resetScreenCounts } from '../src/lib/channels/permission-screen.ts'
import { mkdtempSync } from './tmp'

const RULE = '─'.repeat(60)
/** Claude Code at rest: its input box between two rules. */
const IDLE = `⏺ Done: the build folder is gone.\n\n${RULE}\n❯ \n${RULE}\n  ? for shortcuts\n`
/** Working, the input box still there. */
const WORKING = `⏺ Bash(ls)\n  ⎿  a.txt\n\n✻ Thinking… (3s · esc to interrupt)\n\n${RULE}\n❯ \n${RULE}\n  ? for shortcuts\n`
/** A permission dialog: it takes the input box's place. */
const DIALOG = ` Bash command\n\n   rm -rf /tmp/demo/build\n   Remove the build folder\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don't ask again for rm commands in /tmp/demo\n   3. No, and tell Claude what to do differently (esc)\n`
/** Talking about proceeding, with the box below: no question open. */
const PROSE = `⏺ Do you want to proceed with step 2?\n\n${RULE}\n❯ \n${RULE}\n  ? for shortcuts\n`

const P1 = '0123456789abcdef0123456789abcdef'
const P2 = 'fedcba9876543210fedcba9876543210'
const T0 = Date.parse('2026-12-02T14:53:00.000Z')

describe('what the screen positively shows', () => {
  test('the input box with no dialog: no question open', () => {
    expect(noQuestionOpen(IDLE)).toBe(true)
    expect(noQuestionOpen(WORKING)).toBe(true)
    expect(noQuestionOpen(PROSE)).toBe(true)
  })
  test('a dialog, no screen, or a screen it cannot read: never "no question"', () => {
    expect(noQuestionOpen(DIALOG)).toBe(false)
    expect(noQuestionOpen(null)).toBe(false)
    expect(noQuestionOpen('')).toBe(false)
    expect(noQuestionOpen('some text with no box at all')).toBe(false)
  })
})

describe('closing a waiting prompt from the screen', () => {
  let dir: string, file: string, clock: number
  const now = () => clock
  const ask = (pid: string, askedMs: number) =>
    appendPermissionLine(file, { t: 'asked', pid, request_id: 'abcde', session: 's1', tool: 'Bash', description: 'Remove the build folder', input_preview: '{"command":"rm -rf /tmp/demo/build"}', elided: false, askedAt: new Date(askedMs).toISOString() })
  const look = async (screen: string | null) => closeIfScreenClear(dir, foldedFile(file), async () => screen, { now })
  const stateOf = (pid: string) => foldedFile(file).find(r => r.pid === pid)!
  beforeEach(() => {
    resetScreenCounts()
    dir = join(mkdtempSync(join(tmpdir(), 'syai-permscreen-')), 'web')
    mkdirSync(dir, { recursive: true })
    file = join(dir, PERMISSIONS_FILE)
    clock = T0
  })
  afterEach(() => rmSync(join(dir, '..'), { recursive: true, force: true }))

  test('two looks in a row with no question close it as "gone"', async () => {
    ask(P1, T0)
    clock = T0 + PROMPT_GRACE_MS + 1000
    await look(IDLE)
    expect(stateOf(P1).state).toBe('pending')
    clock += CLEAR_PANE_MS
    const after = await look(WORKING)
    expect(after.find(r => r.pid === P1)).toMatchObject({ state: 'closed', closed: { reason: 'gone' } })
  })

  test('a dialog between the looks starts the count again; a dialog keeps it open', async () => {
    ask(P1, T0)
    clock = T0 + PROMPT_GRACE_MS + 1000
    await look(IDLE)
    clock += CLEAR_PANE_MS
    await look(DIALOG)
    clock += CLEAR_PANE_MS
    await look(IDLE)
    expect(stateOf(P1).state).toBe('pending')
    for (let i = 0; i < 5; i++) { clock += CLEAR_PANE_MS; await look(DIALOG) }
    expect(stateOf(P1).state).toBe('pending')
  })

  test('no screen (not running, no tmux) closes nothing', async () => {
    ask(P1, T0)
    clock = T0 + 60_000
    for (let i = 0; i < 4; i++) { clock += CLEAR_PANE_MS; await look(null) }
    expect(stateOf(P1).state).toBe('pending')
  })

  test('a prompt asked within the grace of the first clear look stays (its dialog may not be drawn yet)', async () => {
    ask(P1, T0)
    clock = T0 + 1000
    await look(IDLE)
    clock += CLEAR_PANE_MS
    await look(IDLE)
    expect(stateOf(P1).state).toBe('pending')
    // Two fresh looks, both well after it was asked: now it goes.
    clock += 10_000
    await look(DIALOG)
    clock += CLEAR_PANE_MS
    await look(IDLE)
    clock += CLEAR_PANE_MS
    await look(IDLE)
    expect(stateOf(P1).state).toBe('closed')
  })

  test('looks closer together than the pace count once', async () => {
    ask(P1, T0)
    clock = T0 + 30_000
    await look(IDLE)
    clock += 100
    await look(IDLE)
    expect(stateOf(P1).state).toBe('pending')
  })

  test('one answered here and not handed over yet is the channel\'s: never closed by the screen', async () => {
    ask(P1, T0)
    ask(P2, T0)
    appendPermissionLine(file, { t: 'answer', pid: P2, behavior: 'allow', by: { surface: 'chat', at: new Date(T0 + 2000).toISOString() } })
    clock = T0 + 30_000
    await look(IDLE)
    clock += CLEAR_PANE_MS
    await look(IDLE)
    expect(stateOf(P1).state).toBe('closed')
    expect(stateOf(P2)).toMatchObject({ state: 'answered', behavior: 'allow' })
  })
})
