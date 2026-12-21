// When an agent last did something or was sent something: a file whose time idle-clear counts from.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'

export function markerPath(ctx: BotContext): string {
  return join(ctx.botDir, '.watchdog', 'last-active')
}

export async function touchMarker(path: string): Promise<void> {
  try {
    await writeFile(path, `${new Date().toISOString()}\n`)
  } catch {
    /* .watchdog may not exist yet on a bot that has never launched — ignore */
  }
}

/** Something happened in the session that a screen looked at once a minute may not show: its idle window starts now. */
export async function noteActive(ctx: BotContext): Promise<void> {
  if (Number(ctx.raw.IDLE_CLEAR_MINUTES) > 0) await touchMarker(markerPath(ctx))
}
