/**
 * Typed delivery for the Telegram channel: for an agent whose Claude Code drops channel
 * notifications (a local model, docs/OLLAMA.md; or channels turned off for the organization),
 * each message the channel's gate lets through is typed into the agent's tmux session, in the
 * same `<channel source="telegram" …>` envelope, by `seeyourai internal inject`, the way the web
 * channel does it (../web/server.ts, ../web/inject.ts). The answer goes back by the agent's own
 * `reply` tool, or, when it doesn't call it, by the reply-fallback hook, which sends the turn's
 * final text with the Bot API (src/lib/channels/telegram-typed.ts).
 *
 * This is only the delivery. Who may send (allowlist, pairing, DM or group policy, mentions) is
 * decided before a message gets here, by the channel's gate; nothing in this file looks at it
 * again and nothing here can let a sender in.
 *
 * At least once: a message stays in `typed-queue.json` of the state folder until the harness
 * reports it submitted, so one that can't be typed yet (the agent is on an earlier turn) is
 * retried in order, and one that is waiting when the process restarts is typed afterwards.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { channelEnvelope, inject, type InjectResult } from '../web/inject.ts'

/** BOT_CHANNEL_DELIVERY=inject: the harness's way of saying that nothing is pushed to this session. */
export const typedDeliveryOn = (env: Record<string, string | undefined>): boolean => env.BOT_CHANNEL_DELIVERY === 'inject'

export interface TypedMessage {
  content: string
  /** The attributes of the tag: chat_id, message_id, user, user_id, ts, …. All strings. */
  meta: Record<string, string>
}

export interface TypedDeliveryOptions {
  stateDir: string
  env: Record<string, string | undefined>
  /** Types one envelope. Default: the harness's `internal inject`. */
  inject?: (text: string) => Promise<InjectResult>
  /** A test's clock: how long to wait before trying again, and what time it is. */
  sleep: (ms: number) => Promise<void>
  now: () => number
  log: (line: string) => void
  /** Says something in a chat, in plain text. */
  tell: (chatId: string, text: string) => Promise<void>
}

export interface TypedDelivery {
  /** Queue one message; typing it starts at once if nothing is ahead of it. */
  enqueue(m: TypedMessage): void
  /** Messages not typed yet. */
  size(): number
  /** Resolves when the queue is empty (or the delivery was stopped). */
  idle(): Promise<void>
  /** Type what an earlier process left in the queue. */
  resume(): void
  stop(): void
}

const RETRY_MS = 2_000
/** Stuck this long: the sender is told. Longer when the only reason is an earlier turn: a local model can take minutes. */
const STUCK_MS = 60_000
const MAX_QUEUE = 100

interface Queued extends TypedMessage {
  /** Set once the sender was told it is stuck. */
  told?: true
}

/** The envelope as it is typed: the picture, if any, is a line the harness adds after escaping. */
export function typedEnvelope(m: TypedMessage): string {
  const { image_path: image, ...meta } = m.meta
  // `[attached image: /path]` ends in `]`, so it is not an image path to Claude Code's paste, and the model reads it as a file.
  return channelEnvelope(image ? `${m.content}\n[attached image: ${image}]` : m.content, meta, 'telegram')
}

export function createTypedDelivery(o: TypedDeliveryOptions): TypedDelivery {
  const file = join(o.stateDir, 'typed-queue.json')
  const type = o.inject ?? ((text: string) => inject(text, o.env))
  const me = o.env.BOT_NAME || 'the agent'
  let queue: Queued[] = []
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(v)) queue = v.filter(m => m && typeof m.content === 'string' && m.meta && typeof m.meta === 'object')
  } catch {
    // none, or half written: nothing to resume
  }
  let running: Promise<void> | null = null
  let stopped = false

  const save = () => {
    try {
      mkdirSync(o.stateDir, { recursive: true, mode: 0o700 })
      writeFileSync(`${file}.tmp`, JSON.stringify(queue), { mode: 0o600 })
      renameSync(`${file}.tmp`, file)
    } catch (e) {
      o.log(`telegram channel: could not save the typed-delivery queue: ${e}`)
    }
  }

  async function pump(): Promise<void> {
    let stuckSince: number | null = null
    let last = ''
    while (queue.length && !stopped) {
      const head = queue[0]!
      const what = `chat ${head.meta.chat_id} message ${head.meta.message_id}`
      const r = await type(typedEnvelope(head))
      if (r.ok) {
        queue.shift()
        save()
        stuckSince = null
        last = ''
        o.log(`telegram channel: typed ${what} into ${me}'s session`)
        continue
      }
      const t = o.now()
      stuckSince ??= t
      // The part after the first colon quotes the agent's screen: that stays in the log.
      if (r.reason !== last) o.log(`telegram channel: NOT DELIVERED ${what} (will retry): ${r.reason}`)
      last = r.reason
      if (!head.told && t - stuckSince >= (r.wait ? 10 * STUCK_MS : STUCK_MS)) {
        head.told = true
        save()
        await o
          .tell(head.meta.chat_id!, `[See Your AI] ${me} has not received this message yet: ${r.reason.split(':')[0]}. Still trying.`)
          .catch(e => o.log(`telegram channel: could not report the stuck message: ${e}`))
      }
      await o.sleep(RETRY_MS)
    }
  }

  const start = () => {
    if (running || stopped || !queue.length) return
    running = pump().finally(() => {
      running = null
      // One that came in as the loop ended.
      if (queue.length && !stopped) start()
    })
  }

  return {
    enqueue(m) {
      queue.push({ content: m.content, meta: m.meta })
      if (queue.length > MAX_QUEUE) {
        const dropped = queue.splice(0, queue.length - MAX_QUEUE)
        o.log(`telegram channel: the typed-delivery queue is over ${MAX_QUEUE}; dropped the oldest ${dropped.length}`)
        for (const d of dropped) {
          o.tell(d.meta.chat_id!, `[See Your AI] ${me} was too far behind and dropped this message. Please send it again.`).catch(e => o.log(`telegram channel: could not report a dropped message: ${e}`))
        }
      }
      save()
      start()
    },
    size: () => queue.length,
    async idle() {
      while (running) await running
    },
    resume: start,
    stop() {
      stopped = true
    },
  }
}
