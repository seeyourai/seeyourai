// The harness's HTTP MCP surface: the fleet as MCP tools, served at /mcp by the daemon,
// stateless with JSON responses. Read-only (list_bots, list_schedules, plan_limits).
//
// Bots use the `claude-plan-limits` SKILL and not this tool: an MCP server's schemas are re-sent with
// every request, a skill costs one line until invoked. This is for other MCP clients.

import { claudeAccounts, claudeAccountViews } from '../ai-setup/index.ts'
import { findHarnessBin } from '../harness/index.ts'
import { planLeft } from '../plan/index.ts'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { schedulesOnComputer, type GatherOpts } from '../schedules/index.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import type { RouteCtx } from '../access/index.ts'
import { rosterFor } from '../host/index.ts'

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
      'How much of the Claude plan is left: the 5-hour and 7-day windows, the per-model weekly caps (which no rate-limit-header tool can see), whether overage billing is on, and a short steer on which model to run work on. On a computer with several Claude accounts these numbers are the first one\'s, which always-on agents run on, and `accounts` lists each with what is left; new jobs and clones use the one marked `primary`. Costs one authenticated GET — no inference is spent measuring.',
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
  {
    name: 'board_usage',
    description: 'What cards cost in LLM use (equivalent API cost at list prices): tokens and dollars per card (its jobs plus its agent\'s own turns). With `id`, one card. Otherwise groups by `by` (agent, label or model; default label) with cards, mean, median, p90 and total, the outlier cards (above the p90 of their label, 10+ cards, over $0.50, with the ratio to the median), and what was spent on no card. `since` limits it, for example 7d or 24h. `outliers` returns only the outliers.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'One card, for example TASK-12.' },
        by: { type: 'string', enum: ['agent', 'label', 'model'] },
        since: { type: 'string', description: 'A window: a number and m, h, d or w (7d).' },
        outliers: { type: 'boolean', description: 'Only the outlier cards.' },
      },
      additionalProperties: false,
    },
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

function buildServer({ Server, CallToolRequestSchema, ListToolsRequestSchema }: Sdk, opts: McpOpts, ctx: RouteCtx): Server {
  const { leaveOut } = rosterFor(ctx, opts.seeyouraiHome ?? defaultHarnessHome())
  const gather = () =>
    schedulesOnComputer({
      botsDir: opts.botsDir,
      seeyouraiHome: opts.seeyouraiHome,
      includeDeclared: true,
      ...(leaveOut ? { leaveOut } : {}),
      hasSession: opts.hasSession,
    }).list()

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
      const r = await planLeft.claude({ fresh })
      // `always` so a client that asked explicitly always gets an answer — the
      // quiet-when-there's-headroom rule exists for injected context, which this
      // is not.
      const advice = planLeft.advice(r, { always: true, quietBelowPct: 0 })
      const home = opts.seeyouraiHome ?? defaultHarnessHome()
      // Who asks cannot be told here, so each account is named with its own numbers.
      const views = claudeAccountViews({ home, env: process.env, claude: () => findHarnessBin('claude', process.env.PATH), now: Date.now })
      const accounts = await (async () => (claudeAccounts(home).length > 1 ? views() : null))().catch(() => null)
      return {
        content: [{ type: 'text', text: JSON.stringify({ ...r, advice, ...(accounts ? { accounts } : {}) }, null, 2) }],
        isError: !r.ok,
      }
    }
    if (name === 'list_schedules') {
      return { content: [{ type: 'text', text: JSON.stringify(await gather(), null, 2) }] }
    }
    if (name === 'board_usage') {
      const a = (request.params.arguments ?? {}) as { id?: unknown; by?: unknown; since?: unknown; outliers?: unknown }
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
      try {
        const { runUsage, sharedScanCache } = await import('../board/app.ts')
        const r = await runUsage({ home: opts.seeyouraiHome ?? defaultHarnessHome(), id: str(a.id), by: str(a.by), since: str(a.since), ...(leaveOut ? { leaveOut } : {}), turns: { cache: sharedScanCache() } })
        const out = a.outliers === true && r && typeof r === 'object' && 'outliers' in r ? { ...r, groups: [] } : r
        return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
      } catch (e) {
        return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true }
      }
    }
    return { content: [{ type: 'text', text: `unknown tool: ${name}` }], isError: true }
  })

  return server
}

// Handle a /mcp request. The Web-Standard stateless transport can't be reused
// across requests (it would collide message ids between clients), so we build a
// fresh server+transport per request — cheap for a low-traffic admin endpoint.
// `ctx`: who asks, as the gate worked it out, so the lists leave the Steward out for a caller it never answers.
export function createMcpHandler(opts: McpOpts): (req: Request, ctx: RouteCtx) => Promise<Response> {
  return async (req, ctx) => {
    const loaded = await (sdk ??= importSdk().catch(e => { sdk = undefined; throw e }))
    const server = buildServer(loaded, opts, ctx)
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
