// The Capacity page: three bots and their sub-agents by model and depth, and the plan meter,
// from tools/capacity/stage.ts (the same example machine its tests and footprint run use).

import { startStageDaemon, stagePaths, writeExampleFleet } from '../../capacity/stage.ts'
import type { StageCtx } from '../lib/serve-kit.ts'

export async function serve(ctx: StageCtx): Promise<void> {
  const p = stagePaths(ctx.root)
  await startStageDaemon(p, writeExampleFleet(p, ctx.now), ctx.port)
}
