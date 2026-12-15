// Every reader of Claude Code's screen, run over the same recorded screens
// (tests/fixtures/claude-code-screens.ts). A Claude Code update that rewords or redraws a screen
// shows up here as soon as that screen is recorded again: the failure names the screen, the
// reading, and the wording it depends on. Inventory: docs/design/claude-code-dependencies.md.

import { describe, expect, test } from 'bun:test'
import { classify } from '../src/lib/bot/bot-readiness.ts'
import { paneFree, paneShowsBackground, paneTypable } from '../src/lib/bot/pane-free.ts'
import { analyzePrompt, inputBox } from '../src/lib/bot/prompt-detect.ts'
import { parseTrustDialog } from '../src/lib/bot/trust-dialog.ts'
import { readScreen } from '../src/lib/claude/turn.ts'
import { classifyPane } from '../src/lib/jobs/stall-watchdog.ts'
import { STARTUP_PROMPTS } from '../src/commands/startup-prompts.ts'
import { boxHolds } from '../src/commands/inject.ts'
import { CLAUDE_CODE_SCREENS as S, CLAUDE_CODE_WORDINGS, type ScreenName, type Wording } from './fixtures/claude-code-screens.ts'

const plain = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, '')

/** What each reader says about one screen, given it the way its caller captures it. */
function readAll(screen: string) {
  const p = plain(screen)
  const prompt = analyzePrompt(p)
  const r = classify({ bot: 'helperbot', sessionUp: true, ageSec: 300, pane: screen, channels: [{ name: 'mail', health: 'connected' }], log: '[x] launching: claude' })
  return {
    /** inject.ts, readScreen: may a message be pasted and Enter pressed? (captured with escapes) */
    box: inputBox(screen).state,
    /** schedules: idle at an empty-or-draft box? (with escapes) */
    idle: readScreen(screen).idle,
    /** idle-sleep, a clone's activity: a label only, nothing is typed on it (captured plain) */
    free: paneFree(p),
    /** idle-clear, restart-after-update, the restart queue, slash commands: may keys go in? (with escapes) */
    typable: paneTypable(screen),
    background: paneShowsBackground(p),
    /** peek, attach, permission notices, stall watchdog */
    kind: prompt.blocked ? prompt.kind : null,
    /** the agent's status on the dashboard */
    readiness: r.state === 'stuck' ? `stuck:${r.stuck}` : r.state,
    /** a clone's stall watchdog */
    stall: classifyPane(p),
    /** what the watchdog answers at launch by itself */
    startup: STARTUP_PROMPTS.find(s => s.matches(p))?.name ?? null,
    /** where TrustAccepter sees the cursor of the trust dialog */
    trust: parseTrustDialog(p)?.cursor ?? null,
  }
}
type Readings = ReturnType<typeof readAll>

const SAFE: Partial<Readings> = { box: 'ready', idle: true, free: 'free', typable: 'free', background: false, kind: null, readiness: 'ready', stall: null, startup: null, trust: null }
const BUSY: Partial<Readings> = { ...SAFE, idle: false, free: 'busy', typable: 'busy' }
const DIALOG: Partial<Readings> = { box: 'absent', idle: false, free: 'blocked', typable: 'blocked', background: false, startup: null, trust: null }

/** What every reader must say about each recorded screen. */
const EXPECTED: Record<Exclude<ScreenName, 'unknownDialog' | 'busyReworded'>, Partial<Readings>> = {
  idle: SAFE,
  busy: BUSY,
  busyFooter: BUSY,
  busySpinnerOnly: { ...SAFE, idle: false }, // only readScreen knows a spinner without the hint (busy-readings.test.ts)
  draft: { ...SAFE, box: 'draft', typable: 'draft' },
  pasted: { ...SAFE, box: 'draft', typable: 'draft' },
  background: { ...SAFE, background: true },
  toolPermission: { ...DIALOG, kind: 'tool-permission', readiness: 'stuck:prompt', stall: 'tool-permission' },
  trust: { ...DIALOG, kind: 'folder-trust', readiness: 'stuck:trust', stall: 'folder-trust', trust: 'yes' },
  devChannels: { ...DIALOG, kind: 'dev-channels', readiness: 'stuck:dev-channels', stall: 'dev-channels', startup: 'development-channels' },
  mcpApproval: { ...DIALOG, kind: 'mcp-approval', readiness: 'stuck:mcp-approval', stall: 'mcp-approval' },
  bypass: { ...DIALOG, readiness: 'stuck:bypass' },
  login: { box: 'absent', idle: false, typable: 'blocked', readiness: 'stuck:login', stall: 'login' },
  notLoggedIn: { ...SAFE, readiness: 'stuck:login' },
  theme: { box: 'absent', idle: false, typable: 'blocked', readiness: 'stuck:first-run' },
  browserConnect: { ...DIALOG, kind: 'browser-connect', readiness: 'stuck:prompt', stall: 'browser-connect', startup: 'browser-connect' },
  feedback: { ...SAFE, free: 'blocked', typable: 'blocked', kind: 'feedback' },
}

const DOC = 'docs/design/claude-code-dependencies.md'
const dependsOn = (screen: ScreenName, reading: string) =>
  CLAUDE_CODE_WORDINGS.filter(w => w.screen === screen && w.reading === reading).map(w => `"${w.says}" (${w.where})`)

/** One readable line per reading that differs, so a failure says where to look. */
function mismatches(name: ScreenName, want: Partial<Readings>): string[] {
  const got = readAll(S[name])
  const out: string[] = []
  for (const [k, v] of Object.entries(want) as [keyof Readings, unknown][]) {
    if (got[k] === v) continue
    const on = dependsOn(name, k)
    out.push(`screen "${name}": ${k} is ${JSON.stringify(got[k])}, expected ${JSON.stringify(v)}.` +
      (on.length ? ` It depends on ${on.join(', ')}.` : '') + ` If this screen was recorded again from a newer Claude Code, its wording changed: see ${DOC}.`)
  }
  return out
}

describe('every reader agrees with the recorded Claude Code screens', () => {
  for (const [name, want] of Object.entries(EXPECTED) as [ScreenName, Partial<Readings>][]) {
    test(name, () => expect(mismatches(name, want)).toEqual([]))
  }

  test('a long paste is recognised by the marker Claude Code folds it into', () => {
    const box = inputBox(S.pasted)
    expect(boxHolds(box, 'one\ntwo\nthree\nfour\nfive')).toBe(true)
    expect(boxHolds(box, 'one\ntwo')).toBe(false)
  })
})

describe('each listed wording is one a reader decides on', () => {
  const key = (w: Wording) => `${w.screen}.${w.reading}: "${w.says}"`
  for (const w of CLAUDE_CODE_WORDINGS) {
    test(key(w), () => {
      const screen = S[w.screen]
      expect(screen.includes(w.says), `"${w.says}" is not on the recorded screen "${w.screen}"`).toBe(true)
      const before = readAll(screen)[w.reading]
      const after = readAll((w.and ? screen.replaceAll(w.and[0], w.and[1]) : screen).replaceAll(w.says, w.becomes))[w.reading]
      // Equal = the reading no longer depends on this wording: take it out of CLAUDE_CODE_WORDINGS and the inventory.
      expect({ wording: w.says, where: w.where, changesTheReading: before !== after }).toEqual({ wording: w.says, where: w.where, changesTheReading: true })
    })
  }
})

// Today's answers on screens a later Claude Code might draw. These are the gaps the inventory
// ranks first; they pin the answer of TODAY so that a fix has to change this test on purpose.
describe('known gaps (today\'s answers; a fix flips them)', () => {
  test('a question in unknown words: no box, so nothing is typed; only the labels miss it', () => {
    const r = readAll(S.unknownDialog)
    expect(r.box).toBe('absent') // the positive check is safe: inject.ts presses nothing
    expect(r.idle).toBe(false)
    // Closed: every place that types looks for the empty input box (paneTypable), and holds.
    expect(r.typable).toBe('blocked')
    // Still a gap, but nothing is typed on it: idle-sleep and a clone's activity read it as free.
    expect(r.free).toBe('free')
    expect(r.kind).toBe(null)
    expect(r.stall).toBe(null) // GAP: a clone on it is not seen as stalled
    expect(r.readiness).toBe('stuck:slow') // seen, but only as "its prompt is not on its screen"
  })

  test('a turn whose hint and spinner were redrawn reads as idle everywhere', () => {
    const r = readAll(S.busyReworded)
    // GAP: every reader says idle: a schedule is typed in (Claude Code queues it), idle-clear may
    // clear, a restart after an update may restart it mid-turn.
    expect(r).toMatchObject({ box: 'ready', idle: true, free: 'free', typable: 'free', readiness: 'ready' })
  })
})
