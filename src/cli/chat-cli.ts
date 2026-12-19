// `seeyourai chat`: the Talk tab of the dashboard, at a terminal.

import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import type { InstanceService } from '../commands/instances.ts'
import { appendMessage, attachmentMessage, createThread, listThreads, MAX_WAIT_MS, readThread, replyAfter, sanitizeId, saveAttachment, waitForReply, type ChatMessage } from '../commands/chat.ts'

export interface ChatCliDeps {
  seeyouraiHome: string
  say: (line: string) => void
  pollMs?: number
  /** How it waits between looks for the answer (a test passes its own). */
  sleep?: (ms: number) => Promise<void>
  /** The clone service: a clone's thread (i-…) is typed into its pane through it, as the dashboard does. */
  instances?: Pick<InstanceService, 'get' | 'say'>
}

/** Who a clone is told a CLI message is from. */
export const CLI_SENDER = 'the seeyourai command line'

/** What the Talk tab takes. */
const MAX_FILE = 25 * 1024 * 1024

/** A bot's words cannot move the cursor or retitle the terminal. */
export const plain = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')

const line = (bot: string, m: ChatMessage) => `[${m.ts}] ${m.direction === 'in' ? 'you' : bot}: ${plain(m.text)}`

export async function chatThreads(d: ChatCliDeps, bot: string): Promise<void> {
  const threads = await listThreads(d.seeyouraiHome, bot)
  for (const t of threads) d.say(`${plain(t.id)}  ${t.count} messages  ${t.lastTs ?? ''}  ${plain(t.title)}`)
  if (!threads.length) d.say(`nothing said to ${bot} yet`)
}

export async function chatShow(d: ChatCliDeps, bot: string, thread: string, limit = 20): Promise<void> {
  const all = await readThread(d.seeyouraiHome, bot, sanitizeId(thread), limit)
  for (const m of all.slice(-limit)) d.say(line(bot, m))
  if (!all.length) d.say(`nothing said in '${thread}' yet`)
}

async function attach(d: ChatCliDeps, bot: string, thread: string, file: string) {
  const s = await stat(file).catch(() => null)
  if (!s?.isFile()) throw new Error(`no such file: ${file}`)
  if (s.size > MAX_FILE) throw new Error(`${file} is bigger than ${MAX_FILE / 1048576} MB`)
  const f = Bun.file(file)
  return saveAttachment(d.seeyouraiHome, bot, thread, await f.bytes(), { filename: basename(file), contentType: f.type })
}

/** false = no answer in that time; the message stays sent. */
export async function chatSend(d: ChatCliDeps, bot: string, thread: string, text: string, waitMs: number, file?: string): Promise<boolean> {
  const id = sanitizeId(thread)
  if (file !== undefined) text = attachmentMessage(text, [await attach(d, bot, id, file)])
  await createThread(d.seeyouraiHome, bot, id)
  const clone = INSTANCE_ID_RE.test(id)
  if (clone) {
    if (!d.instances) throw new Error(`${id} is a clone: it cannot be reached from here`)
    const inst = await d.instances.get(id)
    if (!inst || inst.agent !== bot) throw new Error(`no such clone for ${bot}: ${id}`)
    if (inst.state === 'ended') throw new Error(`clone ${id} has ended, so it would not get this`)
  }
  // The agent skips a clone's thread: only this delivery reaches the clone. Deliver first, so a message the clone never got is not shown as sent.
  if (clone && !(await d.instances!.say(id, CLI_SENDER, text))) throw new Error(`clone ${id} could not be reached from here, so it did not get this (a clone on a worker: use the dashboard)`)
  const sent = await appendMessage(d.seeyouraiHome, bot, id, 'in', text, undefined, undefined, undefined, clone ? { device: CLI_SENDER } : undefined, undefined, undefined, 'command line')
  const end = Date.now() + waitMs
  for (;;) {
    const left = end - Date.now()
    const answer = replyAfter(await waitForReply(d.seeyouraiHome, bot, id, { after: sent.id, waitMs: Math.min(MAX_WAIT_MS, left), pollMs: d.pollMs, sleep: d.sleep }), sent.id)
    if (answer) {
      d.say(plain(answer.text))
      return true
    }
    if (Date.now() >= end) return false
  }
}
