// What each helper (sub-agent) of a bot's live session is doing, not just how many. Who is running
// and who finished is capacity.ts's read (the traps are in subagents.ts); this adds the latest steps,
// read from the TAIL of each agent file, because those files can be large.
//
// A step is one line: the tool and a short, safe summary ("Read: auth.ts", "Bash: run tests").
// Only the tool's name and a few of its inputs are used: a file's base name (never a path), a
// command's own description (never the command), a search pattern. Never a tool's output. Every
// line is clipped and passes maskSecrets.
//
// Cached by path, size, mtime and inode: an agent that wrote nothing since the last poll costs one stat,
// and one that wrote reads only the bytes appended.

import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { maskSecrets } from '../core/mask-secrets.ts'
import type { ScanCache } from '../../plan/cost.ts'
import { type CapacityBot, planUsage } from '../../plan/index.ts'

/** Finished helpers stay in the list this long. */
export const FINISHED_KEEP_MS = 2 * 3_600_000
/** How much of the end of an agent file is read. */
export const TAIL_BYTES = 192 * 1024
/** Steps kept per helper. */
export const STEP_LIMIT = 20
const LINE_MAX = 60

export interface HelperStep {
  /** ISO time. */
  at: string
  tool: string
  /** The one-line form, `Tool: summary`. */
  text: string
}

export interface Helper {
  id: string
  description: string | null
  agentType: string | null
  model: string | null
  /** ISO time. */
  startedAt: string
  lastAt: string
  running: boolean
  depth: number
  /** The newest step, or null before it has made a tool call. */
  step: string | null
}

const clip = (s: string, n = LINE_MAX): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)
/** Any absolute path inside a string becomes its base name. */
const noPaths = (s: string): string => s.replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@+~-]+){2,}/g, m => basename(m.replace(/\\/g, '/')))
const clean = (s: string): string => clip(maskSecrets(noPaths(s.replace(/\s+/g, ' ').trim())))
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** One tool call as a short line. */
export function stepText(tool: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  let what = ''
  switch (tool) {
    case 'Read': case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit':
      what = basename(str(i.file_path ?? i.notebook_path).replace(/\\/g, '/'))
      break
    case 'Bash':
      what = clean(str(i.description)) || 'run a command'
      break
    case 'Grep': case 'Glob':
      what = clean(str(i.pattern))
      break
    case 'Agent': case 'Task':
      what = clean(str(i.description))
      break
    default:
      break
  }
  return clean(what ? `${tool}: ${what}` : tool)
}

interface TailLine {
  type?: string
  timestamp?: string
  message?: { content?: unknown }
}

/** The tool calls in the last bytes of an agent file, oldest first. */
export function stepsOfTail(text: string, limit = STEP_LIMIT): HelperStep[] {
  const out: HelperStep[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"')) continue
    let o: TailLine
    try {
      o = JSON.parse(line)
    } catch {
      continue // the cut first line, or one being written
    }
    if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue
    const at = Number.isFinite(Date.parse(o.timestamp ?? '')) ? new Date(o.timestamp!).toISOString() : ''
    for (const b of o.message!.content as Array<{ type?: string; name?: string; input?: unknown }>) {
      if (b?.type !== 'tool_use' || typeof b.name !== 'string') continue
      out.push({ at, tool: clean(b.name), text: stepText(b.name, b.input) })
    }
  }
  return out.slice(-limit)
}

/** What the step reader needs of the file system, injectable for tests. */
export interface StepIo {
  stat(file: string): Promise<{ size: number; mtimeMs: number; ino: number }>
  /** The bytes in [from, to). */
  read(file: string, from: number, to: number): Promise<Buffer>
}

export const nodeStepIo: StepIo = {
  async stat(file) {
    const s = await stat(file)
    return { size: s.size, mtimeMs: s.mtimeMs, ino: s.ino }
  },
  async read(file, from, to) {
    const fh = await open(file, 'r')
    try {
      const buf = Buffer.alloc(Math.max(0, to - from))
      const { bytesRead } = await fh.read(buf, 0, buf.length, from)
      return buf.subarray(0, bytesRead)
    } finally {
      await fh.close()
    }
  },
}

interface TailEntry { size: number; mtimeMs: number; ino: number; offset: number; steps: HelperStep[] }
const TAILS_MAX = 200

/**
 * The latest steps of agent files, remembered per file (path, size, mtime, inode). An unchanged file
 * costs a stat. A file that grew is read only from where the last read ended (the end of its last
 * complete line), and its new steps join the old; one that grew by more than a tail, shrank, or was
 * replaced is read again as a tail. Each entry holds at most STEP_LIMIT one-line steps.
 */
export function createStepReader(io: StepIo = nodeStepIo, max = TAILS_MAX) {
  const tails = new Map<string, TailEntry>()
  const keep = (file: string, e: TailEntry) => {
    tails.delete(file)
    tails.set(file, e)
    if (tails.size > max) tails.delete(tails.keys().next().value!)
  }
  return {
    get size() { return tails.size },
    /** The latest steps of one agent file. [] when it cannot be read. */
    async read(file: string, limit = STEP_LIMIT): Promise<HelperStep[]> {
      try {
        const st = await io.stat(file)
        const had = tails.get(file)
        if (had && had.size === st.size && had.mtimeMs === st.mtimeMs && had.ino === st.ino) {
          keep(file, had)
          return had.steps.slice(-limit)
        }
        if (had && had.ino === st.ino && st.size >= had.offset && st.size - had.offset <= TAIL_BYTES) {
          const buf = await io.read(file, had.offset, st.size)
          const nl = buf.lastIndexOf(10)
          const added = nl >= 0 ? stepsOfTail(buf.subarray(0, nl + 1).toString('utf8'), STEP_LIMIT) : []
          const steps = [...had.steps, ...added].slice(-STEP_LIMIT)
          keep(file, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, offset: had.offset + nl + 1, steps })
          return steps.slice(-limit)
        }
        const from = Math.max(0, st.size - TAIL_BYTES)
        const buf = await io.read(file, from, st.size)
        let text = buf.toString('utf8')
        if (from > 0) text = text.slice(text.indexOf('\n') + 1) // the first line is cut
        const steps = stepsOfTail(text, STEP_LIMIT)
        const nl = buf.lastIndexOf(10)
        keep(file, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, offset: nl >= 0 ? from + nl + 1 : from === 0 ? 0 : st.size, steps })
        return steps.slice(-limit)
      } catch {
        return []
      }
    },
  }
}

const stepReader = createStepReader()

/** The latest steps of one agent file (cached until it changes). [] when it cannot be read. */
export const readSteps = (file: string, limit = STEP_LIMIT): Promise<HelperStep[]> => stepReader.read(file, limit)

export interface HelperOpts {
  now?: number
  root?: string
  cache?: ScanCache
}

async function gather(bot: CapacityBot, o: HelperOpts) {
  const now = o.now ?? Date.now()
  const input = await planUsage.capacityInput({ bots: [bot], window: 'now', now, root: o.root, cache: o.cache, since: now - FINISHED_KEEP_MS })
  const live = input.sessions.find(s => s.live)?.session
  const agents = input.agents.filter(a => a.session === live && (a.running || a.lastAt >= now - FINISHED_KEEP_MS))
  agents.sort((a, b) => Number(b.running) - Number(a.running) || b.lastAt - a.lastAt)
  return agents
}

/** The helpers of the bot's live session: running first, then those that finished in the last two hours. */
export async function listHelpers(bot: CapacityBot, o: HelperOpts = {}): Promise<Helper[]> {
  try {
    const agents = await gather(bot, o)
    return await Promise.all(agents.map(async a => ({
      id: a.id,
      description: a.description,
      agentType: a.agentType,
      model: a.model ?? a.requestedModel,
      startedAt: new Date(a.startedAt).toISOString(),
      lastAt: new Date(a.lastAt).toISOString(),
      running: a.running,
      depth: a.depth,
      step: a.file ? (await readSteps(a.file, 1))[0]?.text ?? null : null,
    })))
  } catch {
    return []
  }
}

/** One helper's last steps, newest last; null when it is not one of this session's. */
export async function helperSteps(bot: CapacityBot, id: string, o: HelperOpts = {}): Promise<HelperStep[] | null> {
  try {
    const a = (await gather(bot, o)).find(x => x.id === id)
    return a?.file ? await readSteps(a.file) : null
  } catch {
    return null
  }
}
