// A made-up Claude Code transcript tree: a lead session and its sub-agents, nested, written the
// way Claude Code writes them (subagents.ts and agent-scan.ts have the layout). Used by the
// capacity tests, the capacity pictures (bun run media capacity) and the memory measurement (footprint.ts).
// Every name, model mix and number in it is invented.

import { mkdirSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../src/lib/claude/transcript.ts'

export interface ExampleAgent {
  id: string
  type?: string
  description?: string
  /** The model that answers (`claude-opus-5`). */
  model: string
  /** The model asked for, as the meta file has it (`opus`). */
  requested?: string
  /** The agent that spawned it; absent = the lead session. */
  parent?: string
  /** Started this long before `now` (ms). */
  startAgo: number
  /** Ran this long (ms); a running agent runs until now. */
  runMs: number
  running?: boolean
  /** Killed without a word: no stop note, no finished flag, its file just stops at start + runMs. */
  killed?: boolean
  /** Assistant turns, spread evenly over the run. Default 4. */
  turns?: number
  /** Per turn. */
  usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }
  /** Extra bytes of tool output after each turn: a big transcript without more turns. */
  padBytes?: number
  /** Older Claude Code: no parentAgentId and no finished flag in the meta file. */
  oldMeta?: boolean
}

export interface ExampleSession {
  /** The transcripts root (what ~/.claude/projects is). */
  root: string
  /** The bot's working folder: its transcripts are filed under its escaped path. */
  botDir: string
  session: string
  leadModel: string
  agents: ExampleAgent[]
  now: number
}

const iso = (ms: number) => new Date(ms).toISOString()
const line = (o: unknown) => JSON.stringify(o) + '\n'
const toolUseId = (id: string) => `toolu_${id}`

export const stopNote = (id: string, ts: number, type: 'user' | 'queue-operation' = 'queue-operation') =>
  line(type === 'queue-operation'
    ? { type, operation: 'enqueue', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>`, timestamp: iso(ts) }
    : { type, message: { role: 'user', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>` }, timestamp: iso(ts) })

const assistant = (model: string, ts: number, msgId: string, usage: ExampleAgent['usage'] = {}, spawn?: string) =>
  line({
    type: 'assistant',
    timestamp: iso(ts),
    isSidechain: true,
    message: {
      id: msgId,
      model,
      role: 'assistant',
      content: spawn
        ? [{ type: 'tool_use', id: toolUseId(spawn), name: 'Agent', input: { description: 'spawn', prompt: '…' } }]
        : [{ type: 'text', text: 'Working on it.' }],
      usage: {
        input_tokens: usage.input ?? 0,
        output_tokens: usage.output ?? 0,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        cache_creation_input_tokens: usage.cacheWrite ?? 0,
      },
    },
  })

/** Write one session's tree. Returns the session folder. */
export function writeExampleSession(s: ExampleSession): string {
  const project = join(s.root, escapeCwd(s.botDir))
  const sub = join(project, s.session, 'subagents')
  mkdirSync(sub, { recursive: true })
  const children = (id?: string) => s.agents.filter(a => a.parent === id)
  const depthOf = (a: ExampleAgent): number => (a.parent ? 1 + depthOf(s.agents.find(p => p.id === a.parent)!) : 1)
  const endOf = (a: ExampleAgent) => (a.running ? s.now : s.now - a.startAgo + a.runMs)

  // The lead: its own turns, an Agent call per depth-1 child, and a stop for each finished one.
  const leadFile = join(project, `${s.session}.jsonl`)
  let lead = line({ type: 'user', message: { role: 'user', content: 'Start the batch.' }, timestamp: iso(s.now - 6 * 3_600_000) })
  for (const a of children(undefined)) lead += assistant(s.leadModel, s.now - a.startAgo - 1000, `msg_lead_${a.id}`, { input: 3, output: 200, cacheRead: 40_000 }, a.id)
  lead += assistant(s.leadModel, s.now - 60_000, 'msg_lead_last', { input: 3, output: 120, cacheRead: 52_000 })
  for (const a of children(undefined)) if (!a.running && !a.killed) lead += stopNote(a.id, endOf(a) + 500)
  writeFileSync(leadFile, lead)
  utimesSync(leadFile, new Date(s.now - 60_000), new Date(s.now - 60_000))

  for (const a of s.agents) {
    const start = s.now - a.startAgo
    const end = endOf(a)
    const turns = Math.max(1, a.turns ?? 4)
    const file = join(sub, `agent-${a.id}.jsonl`)
    writeFileSync(file, line({ type: 'user', isSidechain: true, agentId: a.id, message: { role: 'user', content: a.description ?? 'Do the task.' }, timestamp: iso(start) }))
    const kids = children(a.id)
    const pad = a.padBytes ? line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(a.padBytes) }] }, timestamp: iso(start) }) : ''
    for (let i = 0; i < turns; i++) {
      const ts = start + Math.round(((i + 1) / (turns + 1)) * (end - start))
      // A message written as two lines (text, then tool use) repeats its usage: counted once.
      appendFileSync(file, assistant(a.model, ts, `msg_${a.id}_${i}`, a.usage))
      appendFileSync(file, assistant(a.model, ts, `msg_${a.id}_${i}`, a.usage, kids[i]?.id))
      if (pad) appendFileSync(file, pad)
    }
    for (const k of kids.slice(turns)) appendFileSync(file, assistant(a.model, end - 1000, `msg_${a.id}_k_${k.id}`, {}, k.id))
    for (const k of kids) if (!k.running && !k.killed) appendFileSync(file, stopNote(k.id, endOf(k) + 500, 'user'))
    const meta: Record<string, unknown> = {
      agentType: a.type ?? 'general-purpose',
      isBuiltIn: true,
      description: a.description ?? 'Do the task',
      toolUseId: toolUseId(a.id),
      spawnDepth: depthOf(a),
      model: a.requested ?? a.model.replace(/^claude-/, '').split('-')[0],
    }
    if (a.parent && !a.oldMeta) meta.parentAgentId = a.parent
    if (!a.oldMeta && !a.running && !a.killed) meta.finished = true
    const metaFile = join(sub, `agent-${a.id}.meta.json`)
    writeFileSync(metaFile, JSON.stringify(meta))
    const mtime = new Date(Math.max(end, ...kids.filter(k => !k.running && !k.killed).map(k => endOf(k) + 500)))
    utimesSync(file, mtime, mtime)
    utimesSync(metaFile, mtime, mtime)
  }
  return join(project, s.session)
}
