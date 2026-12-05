// Talk opened over plain http: demobot (Claude, on Telegram, mail and web; its newest turn is
// from before its launch) and localbot (a local model, on web only).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const DEMO_UP = (14 * 60 + 16) * MIN
const DEMO_TURN = (15 * 60 + 17) * MIN
const LOCAL_UP = 42 * MIN

function exampleMachine(root: string, host: string, now: number): void {
  const botsDir = join(root, '.seeyourai', 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  const bot = (name: string, env: string[]) => {
    const dir = join(root, 'bots', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, ...env].join('\n') + '\n')
    return dir
  }
  const demo = bot('demobot', ["BOT_CMD='claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web'", 'TELEGRAM_BOT_TOKEN=123456789:AAHexampleExampleExampleExample00'])
  bot('localbot', ["BOT_CMD='claude'", 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b'])

  const projects = join(root, '.claude', 'projects', escapeCwd(demo))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(now - DEMO_TURN).toISOString(), message: { model: 'claude-opus-5', role: 'assistant', content: [] } }) + '\n')

  const epoch = (ago: number) => Math.floor((now - ago) / 1000)
  sh('tmux', `args="$*"
case "$args" in
  *=demobot:*pane_pid*) echo 1000 ;;
  *=localbot:*pane_pid*) echo 2000 ;;
  *=demobot:*session_created*) echo ${epoch(DEMO_UP)} ;;
  *=localbot:*session_created*) echo ${epoch(LOCAL_UP)} ;;
  *) exit 1 ;;
esac`)
  psStandIn(sh, [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'],
    [1002, 1001, `bun ${root}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`],
    [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
    [2000, 1, '-zsh'], [2001, 2000, 'claude'], [2004, 2001, 'seeyourai internal channel web'],
  ], now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
