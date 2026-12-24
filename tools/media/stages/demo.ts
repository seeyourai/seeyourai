// The made-up bots of examples/demo/seed (the same five as the demo recordings and the film):
// their mail, chats, watchdog logs and a month of transcripts, from lib/example-home.ts. The
// running ones answer tmux and ps as running and reachable (lib/stand-ins.ts); the host is
// demo-mac, alone on its tailnet.

import { mkdirSync, writeFileSync } from 'node:fs'
import { newJob } from '../../../src/workers/job-store.ts'
import { ago } from '../lib/clock.ts'
import { buildExampleHome } from '../lib/example-home.ts'
import { startExample, type StageCtx } from '../lib/serve-kit.ts'
import { IDLE_PANE, writeStandIns } from '../lib/stand-ins.ts'
import { join } from 'node:path'

/** Finished jobs of the last weeks on another computer, for the Usage page. */
function writeJobs(home: string, now: number): void {
  const dir = join(home, 'jobs')
  mkdirSync(dir, { recursive: true })
  for (const [i, [back, costUsd]] of ([['2h', 2.15], ['1d3h', 4.4], ['6d', 11.2], ['12d', 18.75]] as const).entries()) {
    const endedAt = now - ago(back)
    const job = { ...newJob({ id: `j-example${i}`, worker: 'demo-linux', prompt: 'example job', askedBy: 'gardenbot' }, endedAt - ago('20m')), status: 'done', startedAt: endedAt - ago('20m'), endedAt, costUsd }
    writeFileSync(join(dir, `${job.id}.json`), JSON.stringify(job))
  }
}

export async function serve(ctx: StageCtx): Promise<void> {
  const ex = buildExampleHome(ctx.root, ctx.now)
  const running = ex.bots.filter(b => b.seed.running).map(b => b.name)
  writeStandIns({ dir: join(ctx.root, 'bin'), run: ctx.root, harnessDir: ex.harnessDir, running, startedAt: ctx.now - ago('21h30m'), port: ctx.port })
  if (ctx.arg === 'jobs') writeJobs(ex.home, ctx.now)
  const live = new Set(running)
  await startExample({
    ctx,
    home: ex.home,
    botsDir: ex.botsDir,
    harnessDir: ex.harnessDir,
    hasSession: s => live.has(s),
    capture: () => IDLE_PANE,
  })
}
