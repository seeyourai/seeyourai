#!/usr/bin/env bun
/**
 * scheduler — a bot's due schedules, as channel messages.
 *
 * The harness (src/commands/schedule-channel.ts) writes one JSON file per run into
 * $SEEYOURAI_HOME/scheduler/<bot>/inbox/. This server claims it (inbox → seen) and
 * hands it to the session:
 *   <channel source="scheduler" schedule="…" id="…" attempt="1" ts="…">text</channel>
 *
 * A claim proves nothing: whether the session read it is for the harness to find in
 * the transcript. There is no tool to send. The only tool records "done".
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, watch } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { isMailboxName, writePresence } from '../mail/mail.ts'
import { goingToSleep, whenClientReady } from '../delivery-gate.ts'
import { tryMachineLock } from '../../src/lib/system/machine-lock.ts'
import { writeFileAtomicSync } from '../../src/lib/core/atomic-write.ts'

const SELF = process.env.BOT_NAME ?? ''
const ROOT = join(process.env.SEEYOURAI_HOME || join(homedir(), '.seeyourai'), 'scheduler')
const DIR = join(ROOT, SELF)
const INBOX = join(DIR, 'inbox')
const SEEN = join(DIR, 'seen')
const ACKS = join(DIR, 'acks')
const ID = /^[a-z0-9]{1,16}-[a-f0-9]{8}$/
const say = (s: string) => process.stderr.write(`scheduler[${SELF}]: ${s}\n`)

// Without a bot's name this is somebody's own session in its folder. And Claude Code ignores
// channel messages on some endpoints (docs/OLLAMA.md): no presence then, so that the harness types.
const off = !isMailboxName(SELF) ? 'no usable BOT_NAME' : process.env.BOT_CHANNEL_DELIVERY === 'inject' ? 'this bot takes no channel messages' : ''
if (!off) for (const d of [ROOT, DIR, INBOX, SEEN, ACKS]) mkdirSync(d, { recursive: true, mode: 0o700 })

const mcp = new Server(
  { name: 'scheduler', version: '0.1.0' },
  {
    capabilities: { tools: {}, experimental: { 'claude/channel': {} } },
    instructions: [
      `These are the scheduled tasks of the bot "${SELF}". Its operator set them up in the bot's schedules/ folder, and the harness sends each one when it is due. Do them.`,
      '',
      'They arrive as <channel source="scheduler" schedule="<name>" id="<run id>" attempt="1" ts="...">instructions</channel>. Nobody reads an answer here: reply where the task says to.',
      '',
      'The id names one run. A second message with the same id is a second copy of it, not a second task: if you already did that id, or are on it, do nothing.',
      '',
      'If the message asks for it, call schedule_done with the id and one line on the result once the task is finished. It only records that line.',
    ].join('\n'),
  },
)

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: off ? [] : [
    {
      name: 'schedule_done',
      description: 'Record that a scheduled run is finished. Only for runs whose message asks for it.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The id of the run, from its message.' },
          line: { type: 'string', description: 'One line: the result.' },
        },
        required: ['id', 'line'],
      },
    },
  ],
}))

mcp.setRequestHandler(CallToolRequestSchema, async req => {
  const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], isError })
  if (off || req.params.name !== 'schedule_done') return text(`no such tool: ${req.params.name}`, true)
  const id = String(req.params.arguments?.id ?? '')
  const line = String(req.params.arguments?.line ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!ID.test(id) || !readdirSync(SEEN).some(f => f.startsWith(`${id}-`))) return text(`no such run: ${id.slice(0, 40)}`, true)
  if (!line) return text('line is empty', true)
  writeFileAtomicSync(join(ACKS, `${id}.json`), JSON.stringify({ id, line, at: Date.now() }), { mode: 0o600 })
  return text('recorded')
})

/** Written by the owner of this process, and by nobody else. */
function mine(path: string): boolean {
  const st = lstatSync(path)
  return st.isFile() && st.uid === process.getuid?.() && (st.mode & 0o022) === 0
}

function drain(): void {
  if (goingToSleep()) return // the next launch takes it
  let files: string[]
  try {
    files = readdirSync(INBOX).filter(f => f.endsWith('.json')).sort()
  } catch {
    return
  }
  for (const f of files) {
    try {
      if (!mine(join(INBOX, f))) {
        say(`left alone, not the harness's own file: ${f}`)
        continue
      }
      // The claim: if the harness took it back in this moment, the rename fails.
      renameSync(join(INBOX, f), join(SEEN, f))
      const r = JSON.parse(readFileSync(join(SEEN, f), 'utf8')) as Record<string, unknown>
      if (typeof r.id !== 'string' || !ID.test(r.id) || typeof r.content !== 'string') throw new Error('not a run')
      if (typeof r.expires !== 'number' || Date.now() > r.expires) {
        say(`not sent, too old: ${f}`)
        continue
      }
      void mcp.notification({
        method: 'notifications/claude/channel',
        params: {
          content: r.content,
          meta: { schedule: String(r.schedule ?? ''), id: r.id, attempt: String(r.attempt ?? 1), ts: String(r.ts ?? '') },
        },
      })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') say(`${f}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

// What is sent before the handshake is done is dropped (delivery-gate.ts).
const ready = new Promise<void>(done => whenClientReady(mcp, () => done()))
await mcp.connect(new StdioServerTransport())

// As in mail: the server of a dead session must not go on claiming.
const OWNER_PID = process.ppid
function exitIfOrphaned(): void {
  if (process.ppid === OWNER_PID) return
  say('its session is gone')
  process.exit(0)
}
exitIfOrphaned()
setInterval(exitIfOrphaned, 5_000).unref()

if (off) say(`off: ${off}`)
else {
  await ready
  // One reader at a time. A `claude` that this bot starts itself (claude -p) inherits its
  // name and loads the same server, and must not take the runs. The lock goes with its process.
  const lock = () => tryMachineLock(join(DIR, 'reader.lock'))
  let held = lock()
  if (!held) say('another session of this bot reads already; waiting')
  for (; !held; held = lock()) await Bun.sleep(2000)
  writePresence(ROOT, SELF)
  setInterval(() => writePresence(ROOT, SELF), 20_000).unref()
  drain()
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    watch(INBOX, () => {
      timer ??= setTimeout(() => {
        timer = null
        drain()
      }, 50)
    })
  } catch (e) {
    say(`fs.watch failed (${e}); polling`)
  }
  setInterval(drain, 15_000).unref()
  say('up')
}
