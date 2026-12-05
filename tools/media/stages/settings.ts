// A bot's look and its Telegram. On demo-host: alphabot (running, on Telegram, mail and web; its
// Telegram token is helperbot's too, and two ids may message it), betabot (running, but its web
// channel is not connected, and no Telegram yet), gammabot (stopped) and helperbot (stopped, with
// alphabot's token). Each wears the default Eye-bot in a colour worked out from its name.
// Telegram's getMe is answered here: the token is @example_demo_bot.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOUR, hostStandIns, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const TOKEN = 'TELEGRAM_BOT_TOKEN=123456789:AAHexampleExampleExampleExample00'
const WEB = "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"
const TELEGRAM = "BOT_CMD='claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web'"
const BOTS = [
  { name: 'alphabot', env: [TELEGRAM, TOKEN], pane: 1000, procs: ['telegram', 'mail', 'web'] as const },
  { name: 'betabot', env: [WEB], pane: 2000, procs: ['mail'] as const },
  { name: 'gammabot', env: [WEB] },
  { name: 'helperbot', env: [TELEGRAM, TOKEN] },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...b.env].join('\n') + '\n')
  }
  // Who may message alphabot on Telegram: two example ids.
  const tg = join(home, 'channels', 'alphabot', 'telegram')
  mkdirSync(tg, { recursive: true })
  writeFileSync(join(tg, 'access.json'), JSON.stringify({ dmPolicy: 'allowlist', allowFrom: ['111111111', '222222222'], groups: {}, pending: {} }, null, 2))

  const running = BOTS.filter(b => b.pane)
  sh('tmux', `args="$*"
case "$args" in
${running.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((now - 3 * HOUR) / 1000)} ;;`).join('\n')}
  *) exit 1 ;;
esac`)
  const proc = {
    telegram: `bun ${root}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`,
    mail: 'seeyourai internal channel mail',
    web: 'seeyourai internal channel web',
  }
  psStandIn(sh, running.flatMap(b => [
    [b.pane!, 1, '-zsh'] as const, [b.pane! + 1, b.pane!, 'claude'] as const,
    ...(b.procs ?? []).map((c, i) => [b.pane! + 2 + i, b.pane! + 1, proc[c]] as const),
  ]), now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const running = new Set(BOTS.filter(b => b.pane).map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    botAdmin: {
      telegramFetch: async () => Response.json({ ok: true, result: { id: 123456789, is_bot: true, first_name: 'Example', username: 'example_demo_bot' } }),
    },
  })
}
