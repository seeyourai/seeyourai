// The "Trust this folder?" startup dialog: recognised whatever its default row,
// answered only when the cursor is CONFIRMED on Yes and the dialog names the
// bot's own folder. Panes are verbatim captures (paths replaced) from Claude
// Code 2.1.332 and an older numbered version.

import { describe, expect, test } from 'bun:test'
import { realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { autoAcceptStartupPrompts, type StartupPane } from '../src/commands/startup-prompts.ts'
import { parseTrustDialog, trustDialogHint, trustDialogNames, TrustAccepter } from '../src/lib/bot/trust-dialog.ts'
import { mkdtempSync } from './tmp'

const DIR = '/srv/harness/provisioned/app-0a1b2c3d'
type Row = 'yes' | 'no'

// 2.1.332: unnumbered, "No" first and pre-selected.
function pane332(cursor: Row, dir = DIR): string {
  return `
────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 ${dir}

 Quick safety check: Is this a project you created or one you trust? (Like your
 own code, a well-known open source project, or work from your team). If not,
 take a moment to review what's in this folder first.

 Claude Code'll be able to read, edit, and execute files here.

 ⚠ This folder configures hooks that can run commands without asking, declared
 in .claude/settings.local.json

 Security guide

 ${cursor === 'no' ? '❯' : ' '} No, exit
 ${cursor === 'yes' ? '❯' : ' '} Yes, I trust this folder

 Enter to confirm · Esc to cancel
`
}

function paneOld(cursor: Row, dir = DIR): string {
  return `
 Accessing workspace:
 ${dir}
 Quick safety check: Is this a project you created or one you trust? (Like your
 own code, a well-known open source project, or work from your team). If not,
 ${cursor === 'yes' ? '❯' : ' '} 1. Yes, I trust this folder
 ${cursor === 'no' ? '❯' : ' '} 2. No, exit
 Enter to confirm · Esc to cancel
`
}

const READY = ' ▐▛███▛█   Claude Code v2.1.332\n❯ \n  ⏵⏵ auto mode on\n'
const DEV = ' WARNING: Loading development channels\n ❯ 1. I am using this for local development\n   2. Exit\n Enter to confirm · Esc to cancel\n'

describe('parseTrustDialog', () => {
  test('2.1.332: the cursor starts on No, and Yes is below', () => {
    expect(parseTrustDialog(pane332('no'))).toEqual({ cursor: 'no', moveToYes: 'Down' })
    expect(parseTrustDialog(pane332('yes'))).toEqual({ cursor: 'yes', moveToYes: 'Down' })
  })
  test('older numbered form: Yes first', () => {
    expect(parseTrustDialog(paneOld('yes'))).toEqual({ cursor: 'yes', moveToYes: 'Up' })
    expect(parseTrustDialog(paneOld('no'))).toEqual({ cursor: 'no', moveToYes: 'Up' })
  })
  test('a damaged Yes row still shows its cursor (text printed over the dialog)', () => {
    const p = pane332('yes').replace(' ❯ Yes, I trust this folder', 'e❯oYes, I trust this folderot may be stuck…')
    expect(parseTrustDialog(p)?.cursor).toBe('yes')
  })
  test('no cursor, or two, is not a confirmed row', () => {
    expect(parseTrustDialog(pane332('yes').replace('❯', ' '))?.cursor).toBeNull()
    expect(parseTrustDialog(pane332('yes').replace('   No, exit', ' ❯ No, exit'))?.cursor).toBeNull()
  })
  test('a ❯ to the RIGHT of the label is not a cursor', () => {
    expect(parseTrustDialog(pane332('no').replace('Yes, I trust this folder', 'Yes, I trust this folder ❯'))?.cursor).toBe('no')
  })
  test('other screens are not it', () => {
    expect(parseTrustDialog(READY)).toBeNull()
    expect(parseTrustDialog(DEV)).toBeNull()
    expect(parseTrustDialog('I said "Yes, I trust this folder" yesterday')).toBeNull()
    expect(trustDialogHint(READY)).toBe(false)
    expect(trustDialogHint(DEV)).toBe(false)
  })
  test('a dialog whose Yes row is unreadable is still noticed', () => {
    const p = pane332('no').replace('Yes, I trust this folder', 'xxxxx')
    expect(parseTrustDialog(p)).toBeNull()
    expect(trustDialogHint(p)).toBe(true)
  })
})

describe('trustDialogNames', () => {
  test('exactly the folder', () => {
    expect(trustDialogNames(pane332('no'), DIR)).toBe(true)
    expect(trustDialogNames(paneOld('yes'), DIR)).toBe(true)
  })
  test('not a parent, a child or a sibling with the same prefix', () => {
    expect(trustDialogNames(pane332('no', '/srv/harness'), DIR)).toBe(false)
    expect(trustDialogNames(pane332('no', `${DIR}/memory`), DIR)).toBe(false)
    expect(trustDialogNames(pane332('no', `${DIR}-2`), DIR)).toBe(false)
  })
  test('a wrapped path is joined, and a wrap cannot fake a match', () => {
    expect(trustDialogNames(pane332('no', '/srv/harness/provisioned/\n app-0a1b2c3d'), DIR)).toBe(true)
    expect(trustDialogNames(pane332('no', `${DIR}\n -2`), DIR)).toBe(false)
  })
  test('no path on screen is not a match', () => {
    expect(trustDialogNames(pane332('no').replace('Accessing workspace:', ''), DIR)).toBe(false)
    expect(trustDialogNames(pane332('no'), '')).toBe(false)
  })
})

/** A dialog that behaves like Claude Code's: arrows move, Enter picks. */
class FakeTerminal implements StartupPane {
  keys: string[] = []
  outcome: 'open' | 'trusted' | 'exited' = 'open'
  running = true
  hold?: StartupPane['hold']
  /** Keys to swallow, like the real dialog does just after it opens. */
  ignore = 0
  after = READY
  captures = 0
  constructor(public cursor: Row, public render: (c: Row) => string, public yesBelow = true) {}
  capture = async (): Promise<string | null> => {
    this.captures++
    if (this.outcome === 'open') return this.render(this.cursor)
    return this.after
  }
  sendKey = async (key: 'Up' | 'Down' | 'Enter'): Promise<void> => {
    this.keys.push(key)
    if (this.outcome !== 'open' || this.ignore-- > 0) return
    if (key === 'Enter') {
      this.outcome = this.cursor === 'yes' ? 'trusted' : 'exited'
      if (this.outcome === 'exited') this.running = false
    } else {
      this.cursor = (key === 'Down') === this.yesBelow ? 'yes' : 'no'
    }
  }
  alive = () => this.running
  sleep = async (_ms: number) => {}
}

async function run(t: FakeTerminal, botDir: string, botCmd = 'claude'): Promise<string[]> {
  const lines: string[] = []
  await autoAcceptStartupPrompts(makeTestCtx('trust', { botDir, botCmd }), async m => void lines.push(m), t)
  return lines
}

describe('autoAcceptStartupPrompts: trust dialog', () => {
  test('default No: moves to Yes, then Enter; logs acceptance after it closed', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    const lines = await run(t, DIR)
    expect(t.keys).toEqual(['Down', 'Enter'])
    expect(t.outcome).toBe('trusted')
    expect(lines).toEqual(['auto-accepted the trust-folder prompt (dialog closed, agent running)'])
  })
  test('not a key while someone else answers; the lock is kept until its own key shows', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    let held = false, tries = 0
    const order: string[] = []
    t.hold = async fn => {
      if (++tries <= 5) return null
      held = true
      try { return await fn() } finally { held = false; order.push('free') }
    }
    const send = t.sendKey
    t.sendKey = async k => { expect(held).toBe(true); order.push(k); await send(k) }
    t.sleep = async ms => { if (held) order.push(`wait ${ms}`) }
    await run(t, DIR)
    expect(t.keys).toEqual(['Down', 'Enter'])
    expect(order.slice(0, 5)).toEqual(['Down', 'wait 150', 'Enter', 'wait 500', 'free'])
  })
  test('always held by someone else: not one key', async () => {
    const t = new FakeTerminal('yes', c => pane332(c))
    t.hold = async () => null
    await run(t, DIR)
    expect(t.keys).toEqual([])
  })
  test('older default Yes: just Enter', async () => {
    const t = new FakeTerminal('yes', c => paneOld(c), false)
    await run(t, DIR)
    expect(t.keys).toEqual(['Enter'])
    expect(t.outcome).toBe('trusted')
  })
  test('older form with the cursor on No: Up, then Enter', async () => {
    const t = new FakeTerminal('no', c => paneOld(c), false)
    await run(t, DIR)
    expect(t.keys).toEqual(['Up', 'Enter'])
    expect(t.outcome).toBe('trusted')
  })
  test('keys swallowed while the dialog opens are retried, never Enter on No', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    t.ignore = 3
    await run(t, DIR)
    expect(t.keys).toEqual(['Down', 'Down', 'Down', 'Down', 'Enter'])
    expect(t.outcome).toBe('trusted')
  })
  test('a swallowed Enter is retried, from a re-confirmed Yes', async () => {
    const t = new FakeTerminal('yes', c => pane332(c))
    t.ignore = 1
    await run(t, DIR)
    expect(t.keys).toEqual(['Enter', 'Enter'])
    expect(t.outcome).toBe('trusted')
  })
  test('the cursor never moves: no Enter at all, and a loud line', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    t.ignore = 1000
    const lines = await run(t, DIR)
    expect(t.keys).not.toContain('Enter')
    expect(lines.join('\n')).toContain('TRUST-FOLDER PROMPT NOT ACCEPTED')
    expect(lines.join('\n')).not.toContain('auto-accepted')
  })
  test("another folder's dialog: not one key, and a loud line", async () => {
    const t = new FakeTerminal('yes', c => pane332(c, '/srv/elsewhere'))
    const lines = await run(t, DIR)
    expect(t.keys).toEqual([])
    expect(lines.join('\n')).toMatch(/NOT ACCEPTED.*own folder/)
  })
  test('an unreadable Yes row: not one key, and a loud line', async () => {
    const t = new FakeTerminal('yes', c => pane332(c).replace('Yes, I trust this folder', '####'))
    const lines = await run(t, DIR)
    expect(t.keys).toEqual([])
    expect(lines.join('\n')).toContain('not readable')
  })
  test('the cursor slips back between the check and Enter: no Enter that round', async () => {
    const t = new FakeTerminal('yes', c => pane332(c))
    const real = t.capture
    // First read says Yes; by the confirming read it is on No.
    t.capture = async () => {
      const p = await real()
      if (t.captures === 1) t.cursor = 'no'
      return p
    }
    await run(t, DIR)
    expect(t.keys).toEqual(['Down', 'Enter'])
    expect(t.outcome).toBe('trusted')
  })
  test('the agent dies on the dialog: nothing is logged as accepted', async () => {
    const t = new FakeTerminal('yes', c => pane332(c))
    const send = t.sendKey
    t.sendKey = async k => {
      await send(k)
      t.running = false // exits as the dialog closes
    }
    const lines = await run(t, DIR)
    expect(lines.join('\n')).not.toContain('auto-accepted')
    expect(lines.join('\n')).toContain('The agent exited')
  })
  test('an agent that already exited gets no keys (a stale frame is not a dialog)', async () => {
    const t = new FakeTerminal('yes', c => pane332(c))
    t.running = false
    expect(await run(t, DIR)).toEqual([])
    expect(t.keys).toEqual([])
  })
  test('a symlinked BOT_DIR: the dialog names the resolved path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'trust-'))
    try {
      const t = new FakeTerminal('no', c => pane332(c, realpathSync(root)))
      await run(t, root)
      expect(t.outcome).toBe('trusted')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  test('no trust dialog at all is normal: silent', async () => {
    const t = new FakeTerminal('yes', () => READY)
    expect(await run(t, DIR)).toEqual([])
    expect(t.keys).toEqual([])
  })
  test('trust, then development channels, each logged only once closed', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    const send = t.sendKey
    t.after = DEV
    t.sendKey = async k => {
      const was = t.outcome
      await send(k)
      if (was === 'trusted' && k === 'Enter') t.after = READY
    }
    const lines = await run(t, DIR, 'claude --dangerously-load-development-channels server:web')
    expect(t.keys).toEqual(['Down', 'Enter', 'Enter'])
    expect(lines).toEqual([
      'auto-accepted the trust-folder prompt (dialog closed, agent running)',
      'auto-accepted the development-channels prompt',
    ])
  })
  test('only the trust dialog to answer (a session the dashboard spawns): it stops once that is accepted', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    const lines: string[] = []
    await autoAcceptStartupPrompts({ botDir: DIR, botCmd: 'claude --dangerously-load-development-channels x', tmuxSession: 'adhoc-x' }, async m => void lines.push(m), t, { prompts: [], polls: 30 })
    expect(t.keys).toEqual(['Down', 'Enter'])
    expect(lines).toEqual(['auto-accepted the trust-folder prompt (dialog closed, agent running)'])
    const after = t.captures
    expect(after).toBeLessThan(10) // not another 30 looks after it was accepted
  })
  test('with the startup prompts, it keeps looking after the trust dialog for the next one', async () => {
    const t = new FakeTerminal('no', c => pane332(c))
    await run(t, DIR)
    expect(t.captures).toBeGreaterThan(30)
  })
})

describe('TrustAccepter', () => {
  test('a header scrolled off a short pane is found in the scrollback', async () => {
    const full = pane332('yes')
    const visible = full.slice(full.indexOf(' Claude Code'))
    const keys: string[] = []
    const t = new TrustAccepter(
      { capture: async history => (history ? full : visible), sendKey: async k => void keys.push(k), alive: () => true, pause: async () => {} },
      DIR,
    )
    expect(await t.step(visible)).toBe('open')
    expect(keys).toEqual(['Enter'])
  })
})
