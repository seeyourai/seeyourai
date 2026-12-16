// A bot on Grok Build beside a Claude Code one (docs/AGENT-TOOLS.md#grok-build). On demo-host: helperbot runs
// Claude Code, scoutbot runs grok and is on a turn, which its hooks wrote to
// .watchdog/grok-state.json with the model grok named.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOUR, MIN, hostStandIns, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOTS = [
  { name: 'helperbot', pane: 1000, tool: 'claude', env: ["BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"] },
  { name: 'scoutbot', pane: 2000, tool: 'grok', env: ['BOT_HARNESS=grok'] },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const ago = (min: number) => new Date(now - min * MIN).toISOString()
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...b.env].join('\n') + '\n')
  }
  writeFileSync(join(root, 'bots', 'scoutbot', '.watchdog', 'grok-state.json'), JSON.stringify({ state: 'busy', at: now - 1 * MIN, conversationId: 'example-session', model: 'grok-example-1' }))
  const thread = (bot: string, rows: [string, 'in' | 'out', string, number][]) => {
    const dir = join(home, 'channels', bot, 'web', 'threads')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'voice.jsonl'), rows.map(([id, direction, text, min]) => JSON.stringify({ id, direction, text, ts: ago(min) })).join('\n') + '\n')
  }
  thread('helperbot', [['a1', 'in', 'What is on the list for this afternoon?', 50], ['a2', 'out', 'Water the tomatoes and pick up the parcel before five.', 49]])
  thread('scoutbot', [['b1', 'in', 'Compare the three rain jackets I saved and pick one.', 2]])

  const { sh } = standIns(root)
  sh('tmux', `args="$*"
case "$args" in
${BOTS.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((now - 3 * HOUR) / 1000)} ;;`).join('\n')}
  *capture-pane*) printf '%s\\n' '> What is on the list for this afternoon?' '' '⏺ Water the tomatoes and pick up the parcel before five.' '' '────────────────────────────────────────────' '❯ ' '────────────────────────────────────────────' ;;
  *) exit 1 ;;
esac`)
  // helperbot's channel servers run under Claude Code; scoutbot's under grok, from its .grok/ folder.
  psStandIn(sh, BOTS.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, b.tool],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ] as const), now - 3 * HOUR)
  hostStandIns(sh, host)
  // `grok models` for the model chooser on scoutbot's Settings (lib/harness/grok-models.ts).
  sh('grok', `case "$1" in models) printf '%s\\n' 'Default model: grok-9.1' '' 'Available models:' '  * grok-9.1 (default)' '  - grok-9.0' '  - grok-9.0-mini' ;; *) exit 1 ;; esac`)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const running = new Set(BOTS.map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    capture: () => ['> What is on the list for this afternoon?', '', '⏺ Water the tomatoes and pick up the parcel before five.', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────'].join('\n'),
  })
}
