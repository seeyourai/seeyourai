// The daemon's side of the agent canvas (rules: lib/channels/canvas.ts): reading what the bot's
// channel server wrote, and keeping the person's taps. The canvas itself, `canvas.json`, is
// written only by the bot's channel server (channels/web/canvas.ts); the taps,
// `canvas-taps.json`, only here, so no file has two writers. Both are in the bot's web folder,
// next to its threads (commands/chat.ts chatDir), and survive a restart of either process.

import type { Sender } from '../lib/channels/sender.ts'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import {
  CANVAS_FILE, CANVAS_TAPS_FILE, emptyCanvas, formatTap, isRepeatTap, parseCanvas, pushTap,
  type CanvasState, type Tap, type TapInput,
} from '../lib/channels/canvas.ts'
import { appendMessage, chatDir, sanitizeId } from './chat.ts'

/** Where a tap goes when the page does not say: the thread the Talk page and a bot's Chat tab share. */
export const DEFAULT_TAP_THREAD = 'voice'

export const canvasPath = (home: string, bot: string): string => join(chatDir(home, bot), CANVAS_FILE)

/** The bot's canvas as the channel server last wrote it; an empty one when there is none. */
export async function loadCanvas(home: string, bot: string): Promise<CanvasState> {
  try {
    return parseCanvas(JSON.parse(await readFile(canvasPath(home, bot), 'utf8')), bot)
  } catch {
    return emptyCanvas(bot)
  }
}

export async function loadTaps(home: string, bot: string): Promise<Tap[]> {
  try {
    const log = JSON.parse(await readFile(join(chatDir(home, bot), CANVAS_TAPS_FILE), 'utf8')) as { taps?: Tap[] }
    return Array.isArray(log.taps) ? log.taps : []
  } catch {
    return []
  }
}

// One tap at a time per bot: it reads the log, adds to it and writes it back.
const queue = new Map<string, Promise<unknown>>()
export function inTurn<T>(bot: string, fn: () => Promise<T>): Promise<T> {
  const run = (queue.get(bot) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => {})
  queue.set(bot, tail)
  void tail.then(() => { if (queue.get(bot) === tail) queue.delete(bot) })
  return run
}

export type TapResult =
  | { ok: true; dropped: true }
  | { ok: true; dropped: false; id: string; thread: string; text: string }

/**
 * A tap, stored and told to the bot. Repeated A2UI taps within TAP_REPEAT_MS are dropped.
 * Standing browser controls can send consecutive taps. The bot is told as the person: an ordinary message in `thread`
 * (formatTap), so it needs no new way to hear.
 */
export function recordTap(home: string, bot: string, canvas: CanvasState, input: TapInput, now: Date, sender?: Sender): Promise<TapResult> {
  return inTurn(bot, async () => {
    const taps = await loadTaps(home, bot)
    const tap: Tap = { name: input.name, surfaceId: input.surfaceId, sourceComponentId: input.sourceComponentId, context: input.context, ts: now.toISOString(), epoch: canvas.epoch }
    if (canvas.kind === 'a2ui' && isRepeatTap(taps, tap, now.getTime())) return { ok: true, dropped: true }
    await mkdir(chatDir(home, bot), { recursive: true })
    await writeFileAtomic(join(chatDir(home, bot), CANVAS_TAPS_FILE), JSON.stringify({ v: 1, taps: pushTap(taps, tap) }))
    const thread = sanitizeId(input.thread ?? DEFAULT_TAP_THREAD)
    const text = formatTap(tap)
    const rec = await appendMessage(home, bot, thread, 'in', text, undefined, undefined, undefined, sender, undefined, undefined, 'canvas tap')
    return { ok: true, dropped: false, id: rec.id, thread, text }
  })
}
