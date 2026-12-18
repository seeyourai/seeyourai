// `seeyourai internal buzz-bridge <mode> …`: what the Buzz plugin's host process runs (the plugin
// is bundled with seeyourai: lib/buzz/plugin.ts). A Buzz plugin cannot open local connections or
// read files, so it starts this to carry Buzz's text to seeyourai agents and back.
//
//   agents            prints the agents Buzz may reach, as JSON: [{id, username, name, pictureKey}]
//   picture <id>      prints one agent's picture for Buzz, as JSON: {mime, data (base64), key}
//   say <id> --json   stdin is one JSON message with the context the plugin read (docs/BUZZ.md):
//                     text, channel, thread, message_id, from, owner, community, place, visibility,
//                     members, pubkey, names, earlier thread messages ... (channels/buzz/buzz.ts Inbound)
//   say <id> [from] [channel thread message_id owner]
//                     the older form: stdin's text only. Either way, with the agent's Buzz channel live
//                     it goes there and the agent answers by itself; else into its web chat (one line
//                     and the context block before the text), and the reply is printed
//   reads-others <id> prints {"readOthers":true} when what others wrote may be sent for this agent: the
//                     owner's setting is on and its channel is live in a version that handles it. The plugin
//                     asks before each thread message and sends none of it on any other answer (an
//                     older bridge has no such mode and exits 1)
//   listen            runs while Buzz does: prints what agents post with the buzz channel's
//                     `reply`, as JSON lines {t:'post', id, community, channel, thread, reply_to, text}
//   log               appends stdin (the plugin's own warnings) to buzz/bridge.log
//
// <id> is the agent's permanent ID (`agent_<hex>`, today's `bot_<hex>` too); for a Buzz agent made
// by hand it is a name: the agent of that name, or the token's only agent. Which agents Buzz may
// reach is the `buzz` app token's list (lib/buzz/apply.ts keeps it in line with the setting).

import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppTalkError, createAppTalkClient } from '../../packages/talk-sdk/src/server.ts'
import { buzzAgentDir, buzzRoot, cleanInbound, deliverable, fallbackMessage, othersLive, presenceLive, withoutOthersText, type Inbound } from '../../channels/buzz/buzz.ts'
import { assets } from '../lib/core/assets.ts'
import { loadAppTokens } from '../lib/access/app-tokens.ts'
import { authDir } from '../lib/access/auth-store.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { botsDirOf, readDeclared } from '../lib/bot/bot-roster.ts'
import { BUZZ_APP, buzzTokenPath, readBuzzConfig, readsOthers, wantsBuzz } from '../lib/buzz/config.ts'
import { APP_API_BASE, appApiPortFromEnv } from './app-api.ts'

/** SEEYOURAI_HOME, given by cmdBuzzBridge. */
let HOME = ''
const home = (): string => HOME
const DASHBOARD = process.env.SEEYOURAI_DASHBOARD || `http://127.0.0.1:${Number(process.env.SEEYOURAI_PORT) || 4300}`

const readToken = (): string => {
  try {
    return readFileSync(buzzTokenPath(home()), 'utf8').trim()
  } catch {
    return ''
  }
}
const api = createAppTalkClient({ token: readToken, base: process.env.SEEYOURAI_APP_BASE || `http://127.0.0.1:${(appApiPortFromEnv() ?? 4302)}${APP_API_BASE}` })

// ---------- agent IDs ----------
// Buzz shows `agent_<hex>`. A declaration may still hold `bot_<hex>` (BOT_ID); both name the same hex.
const HEX_ID = /^(?:agent|bot)_([0-9a-f]{16,64})$/
export const hexOf = (id: string): string | null => HEX_ID.exec(id.trim())?.[1] ?? null

export interface DeclaredAgent { bot: string; hex: string; name: string; picture: string; emoji: string }

/** Every agent declared on this computer that has a permanent ID, with its display name. */
export async function declaredAgents(botsDir: string): Promise<DeclaredAgent[]> {
  const out: DeclaredAgent[] = []
  for (const { name: bot, env } of (await readDeclared(botsDir, { sort: true, unreadable: 'skip' })) ?? []) {
    const hex = hexOf(env.BOT_ID || env.AGENT_ID || '')
    if (hex && BOT_NAME_RE.test(bot)) {
      out.push({ bot, hex, name: env.BOT_DISPLAY_NAME || env.AGENT_DISPLAY_NAME || bot, picture: env.BOT_PICTURE || env.AGENT_PICTURE || '', emoji: env.BOT_EMOJI || env.AGENT_EMOJI || '' })
    }
  }
  return out
}

/**
 * The agents Buzz may reach, by name: the `buzz` app token's agents that the owner's Buzz setting
 * also allows. A token made by hand, or left by an older setup, with no setting beside it reaches
 * nobody: only the owner's choice (dashboard, `seeyourai buzz on`) opens an agent to Buzz.
 */
async function reachable(): Promise<string[]> {
  const app = (await loadAppTokens(authDir(home()))).apps.find(a => a.name === BUZZ_APP)
  if (!app) return []
  const config = await readBuzzConfig(home())
  return app.bots.filter(b => wantsBuzz(config, b))
}

/** The agent a Buzz agent talks to. */
async function botFor(agent: string): Promise<string> {
  const hex = hexOf(agent)
  const bots = await reachable()
  if (hex) {
    const d = (await declaredAgents(botsDirOf(home()))).find(x => x.hex === hex)
    if (!d) throw new Error(`no seeyourai agent has the ID ${agent} on this computer (removed?)`)
    if (!bots.includes(d.bot)) throw new Error(`Buzz may not reach ${d.bot}: turn Buzz on for it (seeyourai buzz on ${d.bot})`)
    return d.bot
  }
  const named = agent.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '')
  if (bots.includes(named)) return named
  if (bots.length === 1) return bots[0]!
  throw new Error(`no seeyourai agent for the Buzz agent "${agent}": turn Buzz on for one (seeyourai buzz on ${named || '<agent>'})`)
}

/**
 * May what others wrote go to this agent now? The owner's setting (missing or unreadable means off), and
 * its channel live in a version that keeps their text out of what it stores.
 */
async function mayReadOthers(bot: string): Promise<boolean> {
  return othersLive(home(), bot) && readsOthers(await readBuzzConfig(home()), bot)
}

// ---------- pictures ----------
// Drawn the way seeyourai draws them (src/ui/bot-picture.ts, src/lib/bot/picture.ts): its own avatar still
// or uploaded image, else Eye-bot in its colour, else an emoji or letters on a colour. Buzz needs a real
// image, so channels/buzz/plugin/render.swift draws the last ones (macOS, built once with swiftc).
const COLORS: Record<string, string> = {
  amber: '#fbbf24', orange: '#fb923c', rose: '#fb7185', pink: '#f472b6', violet: '#a78bfa',
  blue: '#60a5fa', sky: '#38bdf8', teal: '#2dd4bf', green: '#4ade80', slate: '#94a3b8',
}
const COLOR_IDS = Object.keys(COLORS)
function hash32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16
  return h >>> 0
}
const colorOf = (bot: string) => COLOR_IDS[hash32(bot) % COLOR_IDS.length]!
const eyebotFrame = (bot: string) => Math.round(((hash32(bot) / 2 ** 32) * 360) / 15) % 24
function initials(bot: string, name: string): string {
  const words = name.split(/\s+/).map(w => [...w].find(g => /^[\p{L}\p{N}]/u.test(g)) ?? '').filter(Boolean)
  if (words.length >= 2) return (words[0]! + words[1]!).toLocaleUpperCase()
  const one = [...(words.length ? name.trim() : bot)].filter(g => /[\p{L}\p{N}]/u.test(g))
  return one.slice(0, 2).join('').toLocaleUpperCase()
}

type Look = { kind: 'still'; etag: string } | { kind: 'eyebot'; frame: number } | { kind: 'badge'; text: string; bg: string }
/** What an agent's picture is, without drawing it. null when the dashboard can't be asked. */
async function lookOf(d: DeclaredAgent): Promise<Look | null> {
  const [kind, a = '', c = ''] = d.picture.split(':')
  if (kind === 'avatar' || kind === 'image') {
    let r: Response
    try { r = await fetch(`${DASHBOARD}/api/bot/${encodeURIComponent(d.bot)}/avatar-still`, { method: 'HEAD' }) } catch { return null }
    if (r.ok) return { kind: 'still', etag: r.headers.get('etag') || r.headers.get('last-modified') || 'still' }
    if (kind === 'avatar') return { kind: 'eyebot', frame: eyebotFrame(d.bot) }
  }
  if ((kind === 'emoji' || kind === 'text') && a) return { kind: 'badge', text: a, bg: COLORS[c] ?? COLORS[colorOf(d.bot)]! }
  return { kind: 'badge', text: d.emoji || initials(d.bot, d.name), bg: COLORS[colorOf(d.bot)]! }
}
const keyOf = (l: Look) => 'v1|' + (l.kind === 'still' ? `still:${l.etag}` : l.kind === 'eyebot' ? `eyebot:${l.frame}` : `badge:${l.text}:${l.bg}`)

const SWIFT = 'channels/buzz/plugin/render.swift'
/** render.swift written beside its build, and compiled once (and again when it changes). */
async function renderer(): Promise<string> {
  const dir = buzzRoot(home())
  const bin = join(dir, 'render')
  const src = join(dir, 'render.swift')
  const text = await assets().read(SWIFT)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let same = false
  try { same = readFileSync(src, 'utf8') === text } catch { /* not written yet */ }
  if (!same) writeFileSync(src, text)
  const fresh = (() => { try { return same && statSync(bin).mtimeMs >= statSync(src).mtimeMs } catch { return false } })()
  if (!fresh) {
    const p = Bun.spawnSync(['swiftc', '-O', src, '-o', bin], { stdout: 'pipe', stderr: 'pipe' })
    if (p.exitCode !== 0) throw new Error(`could not build the picture renderer: ${p.stderr.toString().trim()}`)
  }
  return bin
}

async function pictureOf(d: DeclaredAgent): Promise<{ mime: string; data: string; key: string }> {
  const look = await lookOf(d)
  if (!look) throw new Error('the seeyourai dashboard is not answering')
  const key = keyOf(look)
  const dir = buzzRoot(home())
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (look.kind === 'still') {
    const r = await fetch(`${DASHBOARD}/api/bot/${encodeURIComponent(d.bot)}/avatar-still`)
    if (!r.ok) throw new Error(`could not read ${d.bot}'s picture (${r.status})`)
    const mime = (r.headers.get('content-type') || 'image/png').split(';')[0]!
    let png = new Uint8Array(await r.arrayBuffer())
    if (mime !== 'image/png') {
      // Re-encoded as PNG, so its metadata can be stripped like a drawn one's.
      const src = join(dir, `still-${d.hex}`), dst = join(dir, `still-${d.hex}.png`)
      writeFileSync(src, png)
      const c = Bun.spawnSync(['sips', '-s', 'format', 'png', src, '--out', dst], { stdout: 'pipe', stderr: 'pipe' })
      if (c.exitCode !== 0) throw new Error(`could not convert ${d.bot}'s picture: ${c.stderr.toString().trim()}`)
      png = readFileSync(dst)
    }
    return { mime: 'image/png', data: Buffer.from(barePng(png)).toString('base64'), key }
  }
  const bin = await renderer()
  const out = join(dir, `picture-${d.hex}.png`)
  let args: string[]
  if (look.kind === 'eyebot') {
    const r = await fetch(`${DASHBOARD}/api/avatar/eyebot-stills.webp`)
    if (!r.ok) throw new Error(`could not read Eye-bot (${r.status})`)
    const sheet = join(dir, 'eyebot-stills.webp')
    writeFileSync(sheet, new Uint8Array(await r.arrayBuffer()))
    args = ['crop', sheet, String(look.frame), '128', out]
  } else args = ['badge', look.text, look.bg, out]
  const p = Bun.spawnSync([bin, ...args], { stdout: 'pipe', stderr: 'pipe' })
  if (p.exitCode !== 0) throw new Error(`could not draw ${d.bot}'s picture: ${p.stderr.toString().trim()}`)
  return { mime: 'image/png', data: Buffer.from(barePng(readFileSync(out))).toString('base64'), key }
}

/** The PNG with only the chunks that draw it. Buzz refuses an upload that carries metadata,
 * and macOS writes some (eXIf, sRGB, iCCP ...) into every PNG it makes. */
export function barePng(png: Uint8Array): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.length < 8 || sig.some((b, i) => png[i] !== b)) throw new Error('the picture is not a PNG')
  const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'])
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const parts: Uint8Array[] = [png.subarray(0, 8)]
  for (let i = 8; i + 12 <= png.length;) {
    const len = view.getUint32(i)
    const type = String.fromCharCode(...png.subarray(i + 4, i + 8))
    const end = i + 12 + len
    if (end > png.length) throw new Error('the picture is a broken PNG')
    if (keep.has(type)) parts.push(png.subarray(i, end))
    i = end
    if (type === 'IEND') break
  }
  return Buffer.concat(parts)
}

// ---------- the log ----------
// A small log of what Buzz asked for, so a sync that quietly does nothing can be seen:
// $SEEYOURAI_HOME/buzz/bridge.log, kept under ~200 KB. Never message text.
function note(line: string): void {
  try {
    const dir = buzzRoot(home())
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const log = join(dir, 'bridge.log')
    let old = ''
    try { old = readFileSync(log, 'utf8') } catch { /* none yet */ }
    if (old.length > 200_000) old = old.slice(-100_000)
    writeFileSync(log, old + `${new Date().toISOString()} ${line}\n`, { mode: 0o600 })
  } catch { /* best effort */ }
}

const stdinText = async (): Promise<string> => (await new Response(Bun.stdin.stream()).text()).trim()
const fail = (message: string): never => {
  process.stderr.write(message + '\n')
  process.exit(1)
}

export async function cmdBuzzBridge(args: string[], seeyouraiHome: string): Promise<void> {
  HOME = seeyouraiHome
  const [mode, arg = ''] = args
  if (mode !== 'log') note(`${mode} ${mode === 'say' ? '' : arg}`.trim())

  if (mode === 'log') {
    note(`plugin: ${(await stdinText()).slice(0, 500)}`)
    return
  }

  if (mode === 'agents') {
    try {
      const ok = new Set(await reachable())
      const list = await Promise.all((await declaredAgents(botsDirOf(home()))).filter(d => ok.has(d.bot)).map(async d => {
        const look = await lookOf(d).catch(() => null)
        return { id: `agent_${d.hex}`, username: d.bot, name: d.name, pictureKey: look ? keyOf(look) : null }
      }))
      process.stdout.write(JSON.stringify(list) + '\n')
      return
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
  }

  if (mode === 'picture') {
    try {
      const hex = hexOf(arg)
      const d = hex ? (await declaredAgents(botsDirOf(home()))).find(x => x.hex === hex) : undefined
      if (!d) throw new Error(`no seeyourai agent has the ID ${arg} on this computer`)
      if (!(await reachable()).includes(d.bot)) throw new Error(`Buzz may not reach ${d.bot}`)
      const line = JSON.stringify(await pictureOf(d)) + '\n'
      // Exiting before a pipe drains cuts the output at 64 KB; wait for it to be written.
      await new Promise<void>((done, bad) => process.stdout.write(line, e => (e ? bad(e) : done())))
      return
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
  }

  if (mode === 'reads-others') {
    try {
      process.stdout.write(JSON.stringify({ readOthers: await mayReadOthers(await botFor(arg)) }) + '\n')
      return
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
  }

  if (mode === 'listen') {
    const dir = buzzRoot(home())
    const beat = () => { try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(join(dir, 'listener'), String(Date.now())) } catch { /* best effort */ } }
    beat()
    setInterval(beat, 5000)
    note('listen: started')
    const tick = async () => {
      const byBot = new Map((await declaredAgents(botsDirOf(home())).catch(() => [])).map(d => [d.bot, d.hex]))
      let bots: string[] = []
      try { bots = readdirSync(join(dir, 'agents')) } catch { return }
      for (const bot of bots) {
        const hex = byBot.get(bot)
        const outbox = join(buzzAgentDir(home(), bot), 'outbox')
        let files: string[] = []
        try { files = readdirSync(outbox).filter(f => f.endsWith('.json') && !f.startsWith('.')).sort() } catch { continue }
        for (const f of files) {
          const path = join(outbox, f)
          try {
            const m = JSON.parse(readFileSync(path, 'utf8')) as { community?: string; channel?: string; thread?: string; reply_to?: string; text?: string }
            if (hex && m.channel && m.text) {
              process.stdout.write(JSON.stringify({ t: 'post', id: `agent_${hex}`, community: m.community || '', channel: m.channel, thread: m.thread || '', reply_to: m.reply_to || '', text: m.text }) + '\n')
              note(`listen: post from ${bot}`)
            }
          } catch { /* unreadable: dropped below */ }
          try { unlinkSync(path) } catch { /* gone */ }
        }
      }
    }
    setInterval(() => void tick(), 1000)
    await new Promise(() => {}) // until Buzz stops it
  }

  if (mode === 'say') {
    const input = await stdinText()
    let msg: Inbound
    if (args[2] === '--json') {
      let parsed: Inbound | null = null
      try { parsed = cleanInbound(JSON.parse(input), { fromPlugin: true }) } catch { /* reported below */ }
      if (!parsed) {
        process.stdout.write('say --json: stdin is not a Buzz message')
        process.exit(1)
      }
      msg = parsed
    } else {
      const [from = '', channel = '', thread = '', messageId = '', owner = ''] = args.slice(2)
      msg = { channel, thread, message_id: messageId, from, owner: owner === 'owner', text: input, ts: new Date().toISOString() }
    }
    // Only the owner's own messages reach an agent. Dropped here, before anything is written or sent:
    // no reply goes back to the sender, and the text is never logged.
    if (!deliverable(msg)) {
      const key = /^[0-9a-f]{64}$/.test(msg.pubkey ?? '') ? msg.pubkey!.slice(0, 12) : 'unknown'
      note(`say: dropped a message to ${arg} from ${msg.relayed_from ? 'a relay for another agent' : 'a community member'} ${key}, not the owner`)
      return
    }
    try {
      const bot = await botFor(arg)
      // What others wrote in the thread is kept only when the owner turned "read others" on for this agent.
      // Decided here, before the inbox file is written, and whatever the plugin said about it is overwritten.
      msg = (await mayReadOthers(bot)) ? { ...msg, read_others: true } : withoutOthersText(msg)
      if (msg.channel && msg.message_id && presenceLive(home(), bot)) {
        const inbox = join(buzzAgentDir(home(), bot), 'inbox')
        mkdirSync(inbox, { recursive: true, mode: 0o700 })
        const name = `${Date.now()}-${msg.message_id.replace(/[^0-9a-zA-Z_.-]/g, '').slice(0, 16)}.json`
        writeFileSync(join(inbox, '.' + name), JSON.stringify({ ...msg, ts: new Date().toISOString() }), { mode: 0o600 })
        renameSync(join(inbox, '.' + name), join(inbox, name))
        note(`say: to ${bot} by channel`)
        return // the agent answers through its channel; nothing to print
      }
      const sent = await api.send(bot, fallbackMessage(msg))
      const reply = await api.waitForReply(bot, sent.id, { maxMs: 15 * 60_000 })
      if (!reply) throw new Error(`${bot} has not answered yet; its answer will be on its Talk page`)
      process.stdout.write(reply.text)
      return
    } catch (e) {
      process.stdout.write(e instanceof AppTalkError && e.status === 0 ? 'seeyourai is not running here: start its dashboard (seeyourai daemon)' : e instanceof Error ? e.message : String(e))
      process.exit(1)
    }
  }

  fail('usage: seeyourai internal buzz-bridge agents | picture <id> | reads-others <id> | say <id> [--json | from channel thread message_id owner] | listen | log')
}
