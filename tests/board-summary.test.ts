// `seeyourai board summary`: what is going on across every bot's board (commands/board-summary.ts).
// A throwaway home with example bots; the clock and the other computers' answer are parameters.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/commands/board-cli.ts'
import { SUMMARY_CAP, type RemoteWork } from '../src/commands/board-summary.ts'
import { changeBoard } from '../src/lib/bot/board.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 5, 10, 30)
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

async function home(fn: (h: { dir: (b: string) => string; at: (b: string, title: string, when: Date, status?: string, o?: object) => Promise<void>; run: (args: string[], remote?: () => Promise<RemoteWork | null>) => Promise<{ text: string; code: number }> }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'syai-board-summary-'))
  await mkdir(join(root, 'bots'), { recursive: true })
  const dir = (b: string) => join(root, 'folders', b)
  for (const [b, extra] of [['helperbot', 'BOT_DISPLAY_NAME=Helper\n'], ['gardenbot', '']] as const) {
    await mkdir(dir(b), { recursive: true })
    await writeFile(join(root, 'bots', `${b}.env`), `BOT_DIR=${dir(b)}\nBOT_CMD=true\n${extra}`)
  }
  // A card is made at `when`, so its updated stamp is then.
  const at = async (b: string, title: string, when: Date, status?: string, o: object = {}) => {
    const r = await changeBoard(dir(b), { action: 'add', title, ...o } as never, when)
    if (status) await changeBoard(dir(b), { action: 'move', id: r.board.tasks.find(t => t.title === title)!.id, status }, when)
  }
  const run = (args: string[], remote?: () => Promise<RemoteWork | null>) => runBoard(['summary', ...args], { home: root, env: {}, cwd: root, now: () => NOW, remote })
  try { await fn({ dir, at, run }) } finally { await rm(root, { recursive: true, force: true }) }
}

describe('board summary', () => {
  test('in progress, done in the last day, waiting on the human; old and queued cards are left out', async () => {
    await home(async ({ at, run }) => {
      await at('helperbot', 'Fix the login page', ago(2), 'In Progress')
      await at('helperbot', 'Wrote the report', ago(3), 'Done')
      await at('helperbot', 'Ancient chore', ago(80), 'Done')
      await at('helperbot', 'Queued for later', ago(1))
      await at('gardenbot', 'Water the plan', ago(1), 'In Progress')
      await at('gardenbot', 'Pick a paint colour', ago(5), 'To Do', { assignee: ['@human'] })
      const r = await run([])
      expect(r.code).toBe(0)
      expect(r.text).toBe([
        'Waiting on you (1):',
        '  gardenbot: Pick a paint colour',
        'In progress (2):',
        '  gardenbot: Water the plan',
        '  Helper: Fix the login page',
        'Done in the last 24 hours (1):',
        '  Helper: Wrote the report',
      ].join('\n'))
      expect(r.text).not.toMatch(/TASK-|Ancient|Queued for later/)
    })
  })

  test('lists are capped, the counts stay true', async () => {
    await home(async ({ at, run }) => {
      for (let i = 1; i <= SUMMARY_CAP + 3; i++) await at('gardenbot', `Job ${i}`, ago(1), 'Done')
      await at('helperbot', 'One more finished', ago(1), 'Done')
      const r = await run([])
      expect(r.text).toContain(`Done in the last 24 hours (${SUMMARY_CAP + 4}):`)
      expect(r.text).toContain(`gardenbot: Job 1; Job 2; Job 3; Job 4; Job 5 (+3 more)`)
      expect(r.text).toContain('+1 more on other agents')
      const j = JSON.parse((await run(['--json'])).text)
      expect(j.totals.done).toBe(SUMMARY_CAP + 4)
      expect(j.bots.find((b: any) => b.bot === 'gardenbot').done.cards).toHaveLength(SUMMARY_CAP)
      expect(j.bots.find((b: any) => b.bot === 'gardenbot').done.count).toBe(SUMMARY_CAP + 3)
    })
  })

  test('--json has its shape; an empty home says so', async () => {
    await home(async ({ at, run }) => {
      expect((await run([])).text).toContain('Nothing in progress')
      await at('helperbot', 'Only card', ago(1), 'In Progress')
      const j = JSON.parse((await run(['--json'])).text)
      expect(Object.keys(j).sort()).toEqual(['bots', 'totals', 'unreachable'])
      expect(j.bots).toEqual([{ bot: 'Helper', inProgress: { count: 1, cards: [{ id: 'TASK-1', title: 'Only card' }] }, done: { count: 0, cards: [] }, waiting: { count: 0, cards: [] } }])
      expect(j.unreachable).toEqual([])
    })
  })

  test('another computer: its bots are included, one that does not answer is one line, a failure never throws', async () => {
    await home(async ({ run }) => {
      const remote: RemoteWork = {
        bots: [{ bot: 'notesbot', host: 'demo-host', now: [{ id: 'N-1', title: 'Sort the notes' }, { id: 'N-2', title: 'Needs Alex', waiting: true }], queue: [], done: [{ id: 'N-0', title: 'Filed it', updated: '2026-12-05 08:00' }, { id: 'N-9', title: 'Long ago', updated: '2026-11-20 08:00' }], counts: { now: 2, queue: 0, done: 2 } }],
        hosts: [{ host: 'demo-host', reachable: true }, { host: 'spare-box', reachable: false, error: 'did not answer in time' }],
      }
      const r = await run([], async () => remote)
      expect(r.text).toContain('notesbot@demo-host: Needs Alex')
      expect(r.text).toContain('notesbot@demo-host: Sort the notes; Needs Alex')
      expect(r.text).toContain('notesbot@demo-host: Filed it')
      expect(r.text).not.toContain('Long ago')
      expect(r.text).toContain('Could not reach spare-box: did not answer in time')
      expect((await run([], async () => null)).text).toContain('Could not reach the other computers')
      const thrown = await run([], async () => { throw new Error('boom') })
      expect(thrown.code).toBe(0)
      expect(thrown.text).toContain('Could not reach the other computers')
    })
  })

  test('summary takes no card and no unknown flag', async () => {
    await home(async ({ run }) => {
      expect((await run(['TASK-1'])).code).toBe(1)
      expect((await run(['--bogus'])).text).toContain('unknown flag')
    })
  })
})
