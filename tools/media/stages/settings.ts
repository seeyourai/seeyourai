// A bot's look and its Telegram. On demo-host: alphabot (running, on Telegram, mail and web; its
// Telegram token is helperbot's too, and two ids may message it), betabot (running, but its web
// channel is not connected, and no Telegram yet), gammabot (stopped) and helperbot (stopped, with
// alphabot's token). Each wears the default Eye-bot in a colour worked out from its name.
// Telegram's getMe is answered here: the token is @example_demo_bot.
// arg 'own-avatar': every bot has chosen a picture, and helperbot has a model of its own (the
// skeleton buddy of examples/buddies, as its avatar.vrm) but no still of it yet: the first page that
// shows the model makes one (src/ui/avatar/own-still.ts), and the lists draw it.
// arg 'renamed': helperbot is running and has a display name, "Garden helper" (BOT_DISPLAY_NAME); its
// ID, folder and .env are still helperbot.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeStartedFrom } from '../../../src/lib/bot/started-from-file.ts'
import { AVATAR_FILE } from '../../../src/lib/bot/avatar.ts'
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

/** arg 'started-from': this computer runs 2026.12.22; betabot started on 2026.12.20 and alphabot on 2026.12.22. */
const NOW_VERSION = '2026.12.22'
const STARTED = { alphabot: NOW_VERSION, betabot: '2026.12.20' } as const

/** arg 'renamed': helperbot's display name. */
const RENAMED = "BOT_DISPLAY_NAME='Garden helper'"

/** arg 'about': helperbot's description and AGENTS.md sections. */
const ABOUT_DESC = "BOT_DESCRIPTION='Keeps track of garden chores, watering, and seasonal reminders'"
const ABOUT_MD = [
  '# helperbot',
  '',
  '## Purpose',
  '',
  'Helps plan garden work, track watering schedules, and remind the owner before frost.',
  '',
  '## Personality',
  '',
  'Warm, practical, and concise. Leads with what needs doing today.',
  '',
  '## Memory',
  '',
  'Keep seasonal notes in `memory/MEMORY.md`.',
  '',
].join('\n')

/** arg 'own-avatar': each bot's picture (BOT_PICTURE); helperbot's avatar is its own model. */
const OWN_PICTURES: Record<string, string> = { alphabot: 'avatar', betabot: 'emoji:🦊:amber', gammabot: 'text:GB:teal', helperbot: 'avatar' }

/** The skeleton buddy (examples/buddies/skeleton) as .vrm bytes. Its exporter wants FileReader, which Bun has not: a stand-in, as ui-built.ts does for Eye-bot. */
async function skeletonVrm(): Promise<Uint8Array> {
  const g = globalThis as { FileReader?: unknown }
  if (!('FileReader' in g)) {
    g.FileReader = class {
      result: ArrayBuffer | null = null
      onloadend: (() => void) | null = null
      readAsArrayBuffer(b: Blob) { void b.arrayBuffer().then(r => { this.result = r; this.onloadend?.() }) }
    }
  }
  const make = await import('../../../examples/buddies/skeleton/make.ts')
  return new Uint8Array(await make.makeSkeletonBuddy())
}

function exampleMachine(root: string, host: string, now: number, startedFrom: boolean, own: boolean, renamed = false, about = false): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), about && b.name === 'helperbot' ? ABOUT_MD : `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...b.env, ...(own ? [`BOT_PICTURE=${OWN_PICTURES[b.name]}`] : []), ...(renamed && b.name === 'helperbot' ? [RENAMED] : []), ...(about && b.name === 'helperbot' ? [ABOUT_DESC] : [])].join('\n') + '\n')
    const started = STARTED[b.name as keyof typeof STARTED]
    if (startedFrom && started) mkdirSync(join(dir, '.watchdog'), { recursive: true })
    if (startedFrom && started) writeStartedFrom(join(dir, '.watchdog'), { version: started, kind: 'binary', path: join(root, 'bin', 'seeyourai'), at: new Date(now - 3 * HOUR).toISOString() })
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
  const startedFrom = ctx.arg === 'started-from'
  const own = ctx.arg === 'own-avatar'
  exampleMachine(ctx.root, ctx.host, ctx.now, startedFrom, own, ctx.arg === 'renamed', ctx.arg === 'about')
  if (own) writeFileSync(join(ctx.root, 'bots', 'helperbot', AVATAR_FILE), await skeletonVrm())
  const running = new Set(BOTS.filter(b => b.pane).map(b => b.name))
  await startExample({
    ctx,
    ...(startedFrom ? { version: NOW_VERSION } : {}),
    hasSession: s => running.has(s),
    botAdmin: {
      telegramFetch: async () => Response.json({ ok: true, result: { id: 123456789, is_bot: true, first_name: 'Example', username: 'example_demo_bot' } }),
    },
  })
}
