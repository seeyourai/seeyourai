// Three small fixes, on demo-host: helperbot (running, on Telegram, mail and web) and gardenbot
// (stopped). Bot Mail after a bot is picked; Talk with no bot yet (the page's bot list is
// answered empty in the browser); Talk over plain http, where there is no microphone.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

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
  const channels = "BOT_CMD='claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web'"
  const token = 'TELEGRAM_BOT_TOKEN=123456789:AAHexampleExampleExampleExample00'
  const helper = bot('helperbot', [channels, token, 'BOT_EMOJI=🧭'])
  bot('gardenbot', [channels, token, 'BOT_EMOJI=🌱'])

  // helperbot's newest turn, in the transcript the fleet reads its model from.
  const projects = join(root, '.claude', 'projects', escapeCwd(helper))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(now - 5 * MIN).toISOString(), message: { model: 'claude-opus-5', role: 'assistant', content: [] } }) + '\n')

  // tmux: helperbot's pane, and when its session started. gardenbot has none: it is stopped.
  sh('tmux', `args="$*"
case "$args" in
  *=helperbot:*pane_pid*) echo 1000 ;;
  *=helperbot:*session_created*) echo ${Math.floor((now - 3 * HOUR) / 1000)} ;;
  *) exit 1 ;;
esac`)
  // ps: under helperbot's pane, claude and its channels.
  psStandIn(sh, [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'],
    [1002, 1001, `bun ${root}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`],
    [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
  ], now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: s => s === 'helperbot' })
}
