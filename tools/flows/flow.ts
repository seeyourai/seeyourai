// `flow(name, fn)`: one owner journey as a test. It gets a new install and a way to open people's
// browsers; whatever happens it closes them and stops the dashboard, and when the journey fails it
// leaves a picture of every page it opened (and says where) before the failure is reported.
// `todo(name, fn)`: the same journey written as the owner expects it, for a path that dead-ends
// today. Skipped by default (the name carries the card); FLOWS_RUN_TODO=1 runs them, which is how
// to see they still fail for the stated reason, and how to turn one on when its fix lands (change
// `todo` to `flow`).

import { test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { closeBrowser, newInstall, seat, shootAll, textOf, type Install, type Seat } from './kit.ts'
import { afterAll } from 'bun:test'

export interface Journey {
  inst: Install
  /** A new person's browser (`phone`: a phone). */
  open: (o?: { phone?: boolean }) => Promise<Seat>
  /** What a page says now, for an assertion message that shows where it stopped. */
  say: (p: Page) => Promise<string>
}

/** Kept after a run (the test temp folders are removed): where the failure pictures go. */
export const FAILURES = process.env.SEEYOURAI_FLOW_FAILURES || join(tmpdir(), 'seeyourai-flow-failures')

afterAll(closeBrowser)

export function flow(name: string, fn: (j: Journey) => Promise<void>, o: { https?: boolean; timeout?: number } = {}): void {
  test(name, async () => {
    const pages: Page[] = []
    const seats: Seat[] = []
    const inst = await newInstall({ https: o.https })
    try {
      await fn({
        inst,
        open: async p => { const s = await seat({ ...p, keep: pages }); seats.push(s); return s },
        say: textOf,
      })
    } catch (e) {
      mkdirSync(FAILURES, { recursive: true })
      const shots = await shootAll(FAILURES, name, pages)
      if (e instanceof Error && shots.length) e.message += `\n(pictures of where it stopped: ${shots.join(', ')})`
      throw e
    } finally {
      await Promise.all(seats.map(s => s.ctx.close().catch(() => {})))
      await inst.stop()
    }
  }, o.timeout ?? 60_000)
}

export const todo: typeof flow = (name, fn, o) => (process.env.FLOWS_RUN_TODO ? flow(name, fn, o) : test.skip(name, () => {}))
