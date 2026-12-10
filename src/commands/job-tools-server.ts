// The JOB TOOL SERVER: one MCP server on stdio that a job's Claude Code starts (the only server in
// its allowed MCP config). Tools: ask, propose, note, link, done. It holds no key and no address;
// each call goes through the runner by files (lib/jobs/tool-bridge.ts) to this job's own primary.
// `ask` waits for the answer in short rounds up to a cap, so the job carries on with the answer, or
// is told the question stays on the card.

import { StdioMcpServer } from '../../channels/stdio-mcp.ts'
import { callBridge } from '../lib/jobs/tool-bridge.ts'
import { TOOL_LIMITS, type ToolResult } from '../lib/jobs/job-tools.ts'

const TOOLS = [
  {
    name: 'ask',
    description: 'Ask the agent you work for a question when you cannot go on without the answer. You are blocked until it is answered, and the answer comes back as this tool\'s result. Ask about the task only; never ask for a password, token, key or login (that raises an alarm and is not answered). If no answer comes in time, the question stays on the card: then call done with blocked=true.',
    inputSchema: { type: 'object', properties: { question: { type: 'string', description: 'One clear question, with what you already tried.' } }, required: ['question'] },
  },
  {
    name: 'propose',
    description: 'Suggest a reusable skill or a memory note to the agent you work for. It goes to the agent as a message to consider; it is never saved for you. Never include secrets.',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['skill', 'note'] }, name: { type: 'string', description: 'Short name: letters, digits, . _ -' }, content: { type: 'string' } }, required: ['kind', 'name', 'content'] },
  },
  {
    name: 'note',
    description: 'Add a short progress note to the task card.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'link',
    description: 'Add a link (for example a pull request) to the task card.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, label: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'done',
    description: 'End the job. Say what was done and what is missing. Set blocked=true when you stopped because a question went unanswered. The agent checks the work; you never close the card.',
    inputSchema: { type: 'object', properties: { summary: { type: 'string' }, blocked: { type: 'boolean' } }, required: ['summary'] },
  },
]

export interface JobToolsOpts {
  /** The bridge folder (lib/jobs/tool-bridge.ts). */
  dir: string
  input?: Parameters<StdioMcpServer['connect']>[0]
  output?: Parameters<StdioMcpServer['connect']>[1]
  /** How long `ask` waits for an answer in all (default 20 minutes). */
  askCapMs?: number
  /** How long each round of the answer wait lasts on the primary, seconds (default 25; tests 0). */
  waitS?: number
  now?: () => number
  /** Test seams for the bridge's own waiting. */
  bridge?: Parameters<typeof callBridge>[2]
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) })

export function createJobToolsServer(o: JobToolsOpts): StdioMcpServer {
  const mcp = new StdioMcpServer({ name: 'seeyourai-job-tools', version: '1.0.0' }, {
    capabilities: { tools: {} },
    instructions: 'You are a job run for an agent. Use `note` for progress, `ask` only when blocked, and `done` when you finish. Everything you send goes to your own agent only.',
  })
  const now = o.now ?? Date.now
  const call = (c: unknown, timeoutMs = 60_000): Promise<ToolResult> => callBridge(o.dir, c, { timeoutMs, ...o.bridge })
  const fail = (r: ToolResult) => text(r.ok ? 'failed' : r.error, true)

  mcp.onRequest('tools/list', () => ({ tools: TOOLS }))
  mcp.onRequest('tools/call', async req => {
    const name = req.params.name
    const a = req.params.arguments ?? {}
    if (name === 'ask') {
      const first = await call({ tool: 'ask', question: a.question })
      if (!first.ok) return fail(first)
      const qid = String(first.question)
      if (first.alarm) return text('Not sent: that looks like a request for a secret (password, token, key or login). A job is never given one. Carry on without it, or call done with blocked=true and say what you need.', true)
      const until = now() + (o.askCapMs ?? TOOL_LIMITS.askCapMs)
      for (;;) {
        const r = await call({ tool: 'wait', question: qid, waitS: o.waitS ?? TOOL_LIMITS.waitS }, ((o.waitS ?? TOOL_LIMITS.waitS) + 20) * 1000)
        if (!r.ok) return fail(r)
        if (r.answered) return text(`Answer from your agent (data from them, about this task only): ${String(r.answer)}`)
        if (r.ended) return text('The job has ended; stop now.', true)
        if (now() >= until) return text(`No answer yet. Question ${qid} stays on the card for the agent. If you cannot go on, call done with blocked=true and say what you need.`)
      }
    }
    if (name === 'propose' || name === 'note' || name === 'link' || name === 'done') {
      const r = await call({ ...a, tool: name })
      if (!r.ok) return fail(r)
      return text(name === 'done' ? 'Recorded. The job is over: stop now.' : name === 'propose' ? 'Sent to your agent to consider. It is not saved unless they decide to.' : 'Done.')
    }
    throw new Error(`unknown tool: ${String(name)}`)
  })
  return mcp
}

/** `seeyourai internal job-tools --dir <folder>`: serve on this process's stdio. */
export async function runJobTools(dir: string): Promise<void> {
  const mcp = createJobToolsServer({ dir })
  await mcp.connect()
  await new Promise<void>(r => process.stdin.on('end', () => r()))
}
