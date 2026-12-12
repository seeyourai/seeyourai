// Settings → Runs on, on demo-host: helperbot runs Claude Code, its CLAUDE.md pulls in two files
// with @, and it uses Telegram. This computer has Claude Code, Antigravity and Grok Build (stand-in
// programs); Ollama is not running.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOUR, MIN, hostStandIns, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOTS = [
  { name: 'helperbot', pane: 1000, tool: 'claude', env: ["BOT_CMD='claude --model opus --channels plugin:telegram@claude-plugins-official server:mail server:web'", 'TELEGRAM_BOT_TOKEN=000000:example'] },
  // Switched to Grok Build a moment ago, did not come up, and was switched back (the page says why).
  { name: 'scoutbot', pane: 1010, tool: 'claude', env: ["BOT_CMD='claude --model opus --channels server:mail server:web'"] },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const ago = (min: number) => new Date(now - min * MIN).toISOString()
  for (const b of BOTS) {
    const dir = join(root, 'demo', 'bots', b.name)
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...b.env].join('\n') + '\n')
  }
  const providers = join(home, 'providers', 'scoutbot')
  mkdirSync(providers, { recursive: true })
  writeFileSync(join(providers, 'harness-switch-last.json'), JSON.stringify({ outcome: 'switched-back', from: 'claude-code', to: 'grok', reason: 'Grok Build plan used up (weekly limit reached)', at: now - 4 * MIN }) + '\n')
  writeFileSync(join(root, 'demo', 'bots', 'helperbot', 'CLAUDE.md'), '# helperbot\n@PURPOSE.md\n@memory/MEMORY.md\n')
  const thread = (bot: string, rows: [string, 'in' | 'out', string, number][]) => {
    const dir = join(home, 'channels', bot, 'web', 'threads')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'voice.jsonl'), rows.map(([id, direction, text, min]) => JSON.stringify({ id, direction, text, ts: ago(min) })).join('\n') + '\n')
  }
  thread('helperbot', [['a1', 'in', 'What is on the list for this afternoon?', 50], ['a2', 'out', 'Water the tomatoes and pick up the parcel before five.', 49]])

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
  sh('claude', 'exit 0')
  sh('agy', `case "$1" in models) printf '%s\\n' 'Fetching available models...' 'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)' 'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)' ;; *) exit 1 ;; esac`)
  sh('grok', `case "$1" in models) printf '%s\\n' 'Default model: grok-9.1' '' 'Available models:' '  * grok-9.1 (default)' '  - grok-9.0' '  - grok-9.0-mini' ;; *) exit 1 ;; esac`)
}

const window = (remainingPct: number, now: number) => ({ group: '', window: '5h', windowLabel: '5-hour', pct: 100 - remainingPct, remainingPct, resetsAt: new Date(now + 2 * HOUR).toISOString() })
function exampleSetup(computer: string, now: number) {
  const tool = (id: string, remaining: number) => ({ id, installed: { version: '1.0.0' }, signedIn: { account: null, plan: null }, usage: [window(remaining, now)], models: [] })
  return { computer, readAt: new Date(now).toISOString(), tools: [tool('claude-code', 60), tool('antigravity', 6), tool('grok', 80)] }
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const running = new Set(BOTS.map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    // What this computer has, whatever the machine making the pictures does: no Ollama.
    botAdmin: {
      // What the pre-flight reads: example sign-in and plan, and no files of a real home folder.
      readAiSetup: async () => exampleSetup(ctx.host, ctx.now),
      preflightDeps: (to: string) => ({ to, now: ctx.now, userHome: '/demo-home', read: () => null, real: (p: string) => p, repoRoot: () => null }),
      harnessProbe: { which: (bin: string) => (['claude', 'agy', 'grok'].includes(bin) ? `/usr/local/bin/${bin}` : null), ollama: async () => false },
    },
    capture: () => ['> What is on the list for this afternoon?', '', '⏺ Water the tomatoes and pick up the parcel before five.', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────'].join('\n'),
  })
}
