// The harness's HTTP MCP surface: the fleet as MCP tools, served at /mcp by the daemon,
// stateless with JSON responses. Read-only (list_bots, list_schedules, plan_limits).
//
// Bots use the `claude-plan-limits` SKILL and not this tool: an MCP server's schemas are re-sent with
// every request, a skill costs one line until invoked. This is for other MCP clients.

import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { gatherSchedules, type GatherOpts } from './schedules.ts'
import { planLimits } from '../lib/claude/plan-limits.ts'
import { planAdvice } from '../lib/claude/plan-advice.ts'

export interface McpOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: GatherOpts['hasSession']
  version: string
}

const TOOLS = [
  {
    name: 'list_bots',
    description: 'List every agent the harness knows about (declared + folder agents) with whether it is currently running and how many schedules it has.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'plan_limits',
    description:
      'How much of the Claude plan is left: the 5-hour and 7-day windows, the per-model weekly caps (which no rate-limit-header tool can see), whether overage billing is on, and a short steer on which model to run work on. Costs one authenticated GET — no inference is spent measuring.',
    inputSchema: {
      type: 'object',
      properties: {
        fresh: { type: 'boolean', description: 'Bypass the 60-second cache and re-read from the API.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_schedules',
    description: 'List every agent\'s cron schedules: each schedule\'s cron expression, a plain-English description, the next fire times, and its instruction body. This is the same data the web dashboard renders.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

// The MCP SDK is loaded on the first /mcp request, not with this module: its schemas take about
// 8 MB, and every seeyourai process loads the daemon's modules (the CLI's table of commands),
// including each bot's watchdog for its whole life.
type Sdk = Awaited<ReturnType<typeof importSdk>>
const importSdk = async () => {
  const [{ Server }, { WebStandardStreamableHTTPServerTransport }, { CallToolRequestSchema, ListToolsRequestSchema }] = await Promise.all([
    import('@modelcontextprotocol/sdk/server/index.js'),
    import('@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'),
    import('@modelcontextprotocol/sdk/types.js'),
  ])
  return { Server, WebStandardStreamableHTTPServerTransport, CallToolRequestSchema, ListToolsRequestSchema }
}
let sdk: Promise<Sdk> | undefined

function buildServer({ Server, CallToolRequestSchema, ListToolsRequestSchema }: Sdk, opts: McpOpts): Server {
  const gather = () =>
    gatherSchedules({
      botsDir: opts.botsDir,
      seeyouraiHome: opts.seeyouraiHome,
      includeDeclared: true,
      hasSession: opts.hasSession,
    })

  const server = new Server({ name: 'seeyourai', version: opts.version }, { capabilities: { tools: {} } })

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))

  server.setRequestHandler(CallToolRequestSchema, async request => {
    const name = request.params.name
    if (name === 'list_bots') {
      const bots = (await gather()).map(b => ({ bot: b.bot, dir: b.dir, running: b.running, schedules: b.schedules.length }))
      return { content: [{ type: 'text', text: JSON.stringify(bots, null, 2) }] }
    }
    if (name === 'plan_limits') {
      const fresh = Boolean((request.params.arguments as { fresh?: unknown } | undefined)?.fresh)
      const r = await planLimits({ fresh })
      // `always` so a client that asked explicitly always gets an answer — the
      // quiet-when-there's-headroom rule exists for injected context, which this
      // is not.
      const advice = planAdvice(r, { always: true, quietBelowPct: 0 })
      return {
        content: [{ type: 'text', text: JSON.stringify({ ...r, advice }, null, 2) }],
        isError: !r.ok,
      }
    }
    if (name === 'list_schedules') {
      return { content: [{ type: 'text', text: JSON.stringify(await gather(), null, 2) }] }
    }
    return { content: [{ type: 'text', text: `unknown tool: ${name}` }], isError: true }
  })

  return server
}

// Handle a /mcp request. The Web-Standard stateless transport can't be reused
// across requests (it would collide message ids between clients), so we build a
// fresh server+transport per request — cheap for a low-traffic admin endpoint.
export function createMcpHandler(opts: McpOpts): (req: Request) => Promise<Response> {
  return async req => {
    const loaded = await (sdk ??= importSdk().catch(e => { sdk = undefined; throw e }))
    const server = buildServer(loaded, opts)
    const transport = new loaded.WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
    await server.connect(transport)
    try {
      return await transport.handleRequest(req)
    } finally {
      void transport.close().catch(() => {})
      void server.close().catch(() => {})
    }
  }
}
