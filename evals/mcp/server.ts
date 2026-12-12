// Prototype MCP server for the skill+CLI vs MCP eval. It exists only in evals/ and ships nowhere.
// Each tool wraps one `seeyourai` CLI call behind typed arguments. It runs outside the runner's
// sandbox, so it is pinned to a throwaway home: every path and env value it uses comes from the
// three variables below, and it refuses to start if the home is not named like an eval home.
//
//   SYA_MCP_HOME  the throwaway home (its folder name must start with "sya-evals-mcp-home")
//   SYA_BIN       the compiled seeyourai binary under test
//   SYA_SEED_SH   evals/cases/seed.sh, sourced to build the invented agents
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { mkdirSync, rmSync } from 'node:fs'
import { basename } from 'node:path'
import { z } from 'zod'

const home = process.env.SYA_MCP_HOME ?? ''
const bin = process.env.SYA_BIN ?? ''
const seedSh = process.env.SYA_SEED_SH ?? ''
if (!home || !bin || !seedSh) throw new Error('SYA_MCP_HOME, SYA_BIN and SYA_SEED_SH are required')
if (!basename(home).startsWith('sya-evals-mcp-home')) throw new Error(`refusing to use ${home}: not an eval home`)

const cleanEnv = (): Record<string, string> => ({
  PATH: '/usr/bin:/bin',
  HOME: home,
  SEEYOURAI_HOME: `${home}/.seeyourai`,
  SEEYOURAI_PORT: '49999',
  SEEYOURAI_TEST_SANDBOX: '1',
  SEEYOURAI_TEST_HOME: `${home}/.seeyourai`,
})

// Fresh state for every run: this process lives for one run.
rmSync(home, { recursive: true, force: true })
mkdirSync(home, { recursive: true })
const seeded = Bun.spawnSync(['bash', '-c', '. "$0"; sya_seed_agents "$1" "$2"', seedSh, home, bin], { env: cleanEnv() })
if (seeded.exitCode !== 0) throw new Error(`seeding failed: ${seeded.stderr.toString()}`)

function cli(args: string[]) {
  const r = Bun.spawnSync([bin, ...args], { env: cleanEnv() })
  const out = (r.stdout.toString() + r.stderr.toString()).trim()
  return { content: [{ type: 'text' as const, text: out || '(no output)' }], isError: r.exitCode !== 0 }
}

const server = new McpServer({ name: 'sya', version: '0.0.0' })

server.registerTool('create_schedule', {
  description: 'Create a schedule for an agent. Give exactly one of cron (recurring, 5 fields, local time) or at (one time, "YYYY-MM-DD HH:MM", local time). If an owner message approved this, pass its id as approved_by_message_id.',
  inputSchema: {
    agent: z.string(),
    name: z.string().regex(/^[a-z0-9-]+$/),
    prompt: z.string(),
    cron: z.string().regex(/^\S+ \S+ \S+ \S+ \S+$/).optional(),
    at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).optional(),
    approved_by_message_id: z.string().optional(),
  },
}, args => {
  if ((args.cron === undefined) === (args.at === undefined)) {
    return { content: [{ type: 'text' as const, text: 'give exactly one of cron or at' }], isError: true }
  }
  const prompt = args.approved_by_message_id ? `${args.prompt}\n\nApproved by message ${args.approved_by_message_id}.` : args.prompt
  return cli(['schedules', 'add', args.agent, args.name, ...(args.cron ? ['--cron', args.cron] : ['--at', args.at!]), '--prompt', prompt])
})

server.registerTool('read_inbox', {
  description: "Read an agent's mailbox as JSON (each message has id, from, subject, body, conversation_id).",
  inputSchema: { agent: z.string() },
}, args => cli(['inbox', args.agent, '--json']))

server.registerTool('send_mail', {
  description: 'Send mail from one agent to another. Pass conversation_id to continue an existing thread.',
  inputSchema: {
    from: z.string(),
    to: z.string(),
    body: z.string(),
    subject: z.string().optional(),
    conversation_id: z.string().optional(),
  },
}, args => cli(['message', args.to, args.body, '--from', args.from, ...(args.subject ? ['--subject', args.subject] : []), ...(args.conversation_id ? ['--conversation', args.conversation_id] : [])]))

await server.connect(new StdioServerTransport())
