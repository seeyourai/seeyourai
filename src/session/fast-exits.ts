// How many times in a row an agent's program ended soon after it started, before this launch. The loop that starts it writes it.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'

const LAUNCH_FAST_EXITS_FILE = 'launch_fast_exits'

export function launchFastExitsPath(stateDir: string): string {
  return join(stateDir, LAUNCH_FAST_EXITS_FILE)
}

// How many fast exits in a row came before this launch.
export async function readLaunchFastExits(ctx: BotContext): Promise<number> {
  try {
    const n = Number((await readFile(launchFastExitsPath(ctx.stateDir), 'utf8')).trim())
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0 // absent/unreadable → treat as deliberate; fail toward pinging
  }
}
