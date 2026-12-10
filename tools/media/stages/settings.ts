// A bot's look and its Telegram. On demo-host: alphabot (running, on Telegram, mail and web; its
// Telegram token is helperbot's too, and two ids may message it), betabot (running, but its web
// channel is not connected, and no Telegram yet), gammabot (stopped) and helperbot (stopped, with
// alphabot's token). Each wears the default Eye-bot in a colour worked out from its name.
// Telegram's getMe is answered here: the token is @example_demo_bot.
// arg 'own-avatar': every bot has chosen a picture, and helperbot has a model of its own (the
// skeleton buddy of examples/buddies, as its avatar.vrm) but no still of it yet: the first page that
// shows the model makes one (src/ui/avatar/own-still.ts), and the lists draw it.
// arg 'own-avatar-loop': the same, with helperbot running; the page also makes the model's idle loop
// (src/ui/avatar/own-loop.ts).
// arg 'renamed': helperbot is running and has a display name, "Garden helper" (BOT_DISPLAY_NAME); its
// ID, folder and .env are still helperbot.
// arg 'picture-image': alphabot's picture is an uploaded still (picture.png), and a short web chat
// shows that still in the sidebar, the Talk header and the thread.

import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'
import { writeStartedFrom } from '../../../src/lib/bot/started-from-file.ts'
import { AVATAR_FILE } from '../../../src/lib/bot/avatar.ts'
import { HOUR, hostStandIns, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const TOKEN = 'TELEGRAM_BOT_TOKEN=123456789:AAHexampleExampleExampleExample00'
const WEB = "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"
const TELEGRAM = "BOT_CMD='claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web'"
type ExampleBot = { name: string; env: string[]; pane?: number; procs?: readonly ('telegram' | 'mail' | 'web')[] }
const BOTS: ExampleBot[] = [
  { name: 'alphabot', env: [TELEGRAM, TOKEN], pane: 1000, procs: ['telegram', 'mail', 'web'] },
  { name: 'betabot', env: [WEB], pane: 2000, procs: ['mail'] },
  { name: 'gammabot', env: [WEB] },
  { name: 'helperbot', env: [TELEGRAM, TOKEN] },
]
/** arg 'own-avatar-loop': the same, with helperbot running. */
const HELPER_RUNNING: ExampleBot[] = BOTS.map(b => (b.name === 'helperbot' ? { ...b, env: [WEB], pane: 3000, procs: ['mail', 'web'] } : b))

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

/** A small still PNG: a green circle on gold, so a circle crop still reads as a picture. */
function examplePng(size = 128): Buffer {
  const crc32 = (buf: Buffer): number => {
    let c = ~0
    for (const b of buf) {
      c ^= b
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    return ~c >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const rows: Buffer[] = []
  const cx = (size - 1) / 2
  const r2 = (size * 0.34) ** 2
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4)
    for (let x = 0; x < size; x++) {
      const inside = (x - cx) ** 2 + (y - cx) ** 2 <= r2
      const o = 1 + x * 4
      if (inside) { row[o] = 0x14; row[o + 1] = 0x8a; row[o + 2] = 0x6a }
      else { row[o] = 0xf6; row[o + 1] = 0xc4; row[o + 2] = 0x45 }
      row[o + 3] = 255
    }
    rows.push(row)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

function exampleMachine(root: string, host: string, now: number, startedFrom: boolean, own: boolean, renamed = false, about = false, pictured = false, bots: ExampleBot[] = BOTS): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  for (const b of bots) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), about && b.name === 'helperbot' ? ABOUT_MD : `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, ...b.env, ...(own ? [`BOT_PICTURE=${OWN_PICTURES[b.name]}`] : []), ...(pictured && b.name === 'alphabot' ? ['BOT_PICTURE=image'] : []), ...(renamed && b.name === 'helperbot' ? [RENAMED] : []), ...(about && b.name === 'helperbot' ? [ABOUT_DESC] : [])].join('\n') + '\n')
    const started = STARTED[b.name as keyof typeof STARTED]
    if (startedFrom && started) mkdirSync(join(dir, '.watchdog'), { recursive: true })
    if (startedFrom && started) writeStartedFrom(join(dir, '.watchdog'), { version: started, kind: 'binary', path: join(root, 'bin', 'seeyourai'), at: new Date(now - 3 * HOUR).toISOString() })
  }
  // Who may message alphabot on Telegram: two example ids.
  const tg = join(home, 'channels', 'alphabot', 'telegram')
  mkdirSync(tg, { recursive: true })
  writeFileSync(join(tg, 'access.json'), JSON.stringify({ dmPolicy: 'allowlist', allowFrom: ['111111111', '222222222'], groups: {}, pending: {} }, null, 2))

  const running = bots.filter(b => b.pane)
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
  const own = ctx.arg === 'own-avatar' || ctx.arg === 'own-avatar-loop'
  const pictured = ctx.arg === 'picture-image'
  const bots = ctx.arg === 'own-avatar-loop' ? HELPER_RUNNING : BOTS
  exampleMachine(ctx.root, ctx.host, ctx.now, startedFrom, own, ctx.arg === 'renamed', ctx.arg === 'about', pictured, bots)
  if (own) writeFileSync(join(ctx.root, 'bots', 'helperbot', AVATAR_FILE), await skeletonVrm())
  if (ctx.arg === 'own-avatar-loop') {
    // One message, just sent: helperbot is on it.
    const threads = join(ctx.root, '.seeyourai', 'channels', 'helperbot', 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'voice.jsonl'), JSON.stringify({ id: 'm1', direction: 'in', text: 'Can you plan the watering for this week?', ts: new Date(ctx.now - 60_000).toISOString() }) + '\n')
  }
  if (pictured) {
    writeFileSync(join(ctx.root, 'bots', 'alphabot', 'picture.png'), examplePng())
    const threads = join(ctx.root, '.seeyourai', 'channels', 'alphabot', 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    const line = (id: string, direction: 'in' | 'out', text: string, minutesAgo: number) =>
      JSON.stringify({ id, direction, text, ts: new Date(ctx.now - minutesAgo * 60_000).toISOString() })
    writeFileSync(join(threads, 'voice.jsonl'), [
      line('m1', 'in', 'How is the garden?', 50),
      line('m2', 'out', 'Watered the tomatoes by the gate.', 40),
    ].join('\n') + '\n')
  }
  const running = new Set(bots.filter(b => b.pane).map(b => b.name))
  await startExample({
    ctx,
    ...(startedFrom ? { version: NOW_VERSION } : {}),
    hasSession: s => running.has(s),
    // arg 'own-avatar-loop': helperbot's screen is Claude Code at its prompt, so it reads as running and ready.
    ...(ctx.arg === 'own-avatar-loop' ? { capture: () => ['> Water the tomatoes at six.', '', '⏺ Done: a reminder at 18:00.', '', '─'.repeat(44), '❯ ', '─'.repeat(44)].join('\n') } : {}),
    botAdmin: {
      telegramFetch: async () => Response.json({ ok: true, result: { id: 123456789, is_bot: true, first_name: 'Example', username: 'example_demo_bot' } }),
    },
  })
}
