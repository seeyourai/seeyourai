// The made-up bots of examples/demo/seed (the same five as the demo recordings and the film):
// their mail, chats, watchdog logs and a month of transcripts, from lib/example-home.ts. The
// running ones answer tmux and ps as running and reachable (lib/stand-ins.ts); the host is
// demo-mac, alone on its tailnet.

import { ago } from '../lib/clock.ts'
import { buildExampleHome } from '../lib/example-home.ts'
import { startExample, type StageCtx } from '../lib/serve-kit.ts'
import { IDLE_PANE, writeStandIns } from '../lib/stand-ins.ts'
import { join } from 'node:path'

export async function serve(ctx: StageCtx): Promise<void> {
  const ex = buildExampleHome(ctx.root, ctx.now)
  const running = ex.bots.filter(b => b.seed.running).map(b => b.name)
  writeStandIns({ dir: join(ctx.root, 'bin'), run: ctx.root, harnessDir: ex.harnessDir, running, startedAt: ctx.now - ago('21h30m'), port: ctx.port })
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
