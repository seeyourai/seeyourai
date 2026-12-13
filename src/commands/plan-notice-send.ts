import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { changeBoard, loadBoard, stamp } from '../lib/bot/board.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { alertClock } from '../lib/claude/auth-health.ts'
import { planNotices } from '../lib/jobs/plan-notice.ts'
import type { Placement } from '../lib/jobs/placement.ts'
import { withMachineLock } from '../lib/system/machine-lock.ts'
import { appendThreadLine, readThread, type ChatMessage } from './chat.ts'

type NoticeCard = { bot: string; id: string; dir: string }
type PendingNotice = { agent: string; text: string; at: string; card?: NoticeCard }
type NoticeState = Record<string, { reset: number | null; pending?: PendingNotice }>
const AUTHOR = 'Auto mode'

async function deliver(home: string, key: string, { agent, text, at, card }: PendingNotice): Promise<void> {
  const id = createHash('sha256').update(`auto-plan-limit:${key}`).digest('hex').slice(0, 16)
  if (!(await readThread(home, agent, 'main', 0)).some(m => m.id === id)) {
    await appendThreadLine<ChatMessage>(home, agent, 'main', { id, ts: at, direction: 'out', text })
  }
  if (card) {
    const board = await loadBoard(card.dir, card.bot)
    const task = board.tasks.find(t => t.id === card.id)
    const date = new Date(at)
    if (task && !task.comments.some(c => c.author === AUTHOR && c.created === stamp(date) && c.body === text)) {
      await changeBoard(card.dir, { action: 'note', id: card.id, text }, date, AUTHOR, { bot: card.bot, by: 'bot' })
    }
  }
}

/** Save the intended recipient before appending, so a retry on another agent keeps the original thread. */
export async function sendPlanNotices(o: {
  home: string; agent: string; placement: Placement; now: number; card?: NoticeCard
  config: Record<string, string | undefined>; log: (line: string) => void
}): Promise<void> {
  if (!o.placement.planSkips?.length) return
  const path = join(o.home, 'plan-notices.json')
  await withMachineLock(`${path}.lock`, async () => {
    const state: NoticeState = await readFile(path, 'utf8').then(JSON.parse, e => {
      if (e.code === 'ENOENT') return {}
      throw e
    })
    const notices = planNotices(o.placement, new Set(Object.keys(state)), o.now, alertClock(o.config))
    let changed = false
    for (const [key, entry] of Object.entries(state)) {
      if (entry.reset !== null && entry.reset <= o.now) {
        delete state[key]
        changed = true
      }
    }
    for (const { key, reset, text } of notices) {
      state[key] = { reset, pending: { agent: o.agent, text, at: new Date(o.now).toISOString(), card: o.card } }
      changed = true
    }
    const save = () => writeFileAtomic(path, `${JSON.stringify(state)}\n`, { mode: 0o600 })
    if (changed) await save()
    changed = false
    for (const [key, entry] of Object.entries(state)) {
      if (!entry.pending) continue
      try {
        await deliver(o.home, key, entry.pending)
        delete entry.pending
        changed = true
      } catch (e) {
        o.log(`auto mode: plan notice delivery failed: ${String(e)}`)
      }
    }
    if (changed) await save()
  })
}
