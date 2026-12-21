// A bot on Ollama beside a Claude Code one (docs/OLLAMA.md). On demo-host: helperbot runs Claude
// Code, gardenbot runs on a stand-in Ollama that lists three invented models at /api/tags, for the
// Model dropdown in its Settings (harness/shared/ollama-models.ts).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOUR, hostStandIns, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const CMD = "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"
// Already as a provider bot wants it (see suggestProviderCmd), reading chat files by the plain Read tool: the page then
// suggests no rewrite, which would name the stage's own folder in a Read(...) rule.
const PROVIDER_CMD = "BOT_CMD='claude --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react Read'"
const BOTS = [
  { name: 'helperbot', pane: 1000, env: [CMD] },
  { name: 'gardenbot', pane: 2000, env: ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=demo-model:8b', PROVIDER_CMD] },
]

export async function serve(ctx: StageCtx): Promise<void> {
  const ollama = Bun.serve({
    port: 11499, // fixed, so the picture is the same each time; not Ollama's own 11434
    hostname: '127.0.0.1',
    fetch: () => Response.json({ models: [{ name: 'demo-model:8b', size: 4_700_000_000 }, { name: 'demo-coder:14b', size: 9_000_000_000 }, { name: 'demo-tiny:latest', size: 1_300_000_000 }] }),
  })
  const botsDir = join(ctx.root, '.seeyourai', 'bots')
  mkdirSync(botsDir, { recursive: true })
  for (const b of BOTS) {
    const dir = join(ctx.root, 'bots', b.name)
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...(b.name === 'gardenbot' ? [`BOT_PROVIDER_URL=http://127.0.0.1:${ollama.port}`] : []), ...b.env].join('\n') + '\n')
  }
  const { sh } = standIns(ctx.root)
  sh('tmux', `args="$*"
case "$args" in
${BOTS.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((ctx.now - 3 * HOUR) / 1000)} ;;`).join('\n')}
  *capture-pane*) printf '%s\\n' '────────────────────────────────────────────' '❯ ' '────────────────────────────────────────────' ;;
  *) exit 1 ;;
esac`)
  psStandIn(sh, BOTS.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ] as const), ctx.now - 3 * HOUR)
  hostStandIns(sh, ctx.host)
  const running = new Set(BOTS.map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    capture: () => ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────'].join('\n'),
  })
}
