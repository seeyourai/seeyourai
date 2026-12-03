// `seeyourai admin enroll` / `admin show`: the OPERATOR who receives framework notifications.
// Enrollment proves control of the account: you DM a one-time code to your bot, the sender's
// NUMERIC id is captured, and a test notification is sent.

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath, botsDirOf, declaredFiles, readDeclared } from '../lib/bot/bot-roster.ts'
import { globalConfigPath, loadGlobalConfig, resolveOperator } from '../lib/channels/operator.ts'
import { sendTelegram } from './notify.ts'

interface TgBot {
  name: string
  token: string
}

// A declared bot that has a Telegram token — the one we poll getUpdates on and
// send the test through. Prefers an explicitly named bot.
async function pickTelegramBot(botsDir: string, prefer?: string): Promise<TgBot | null> {
  const files = await declaredFiles(botsDir, { sort: false })
  if (files === null) return null
  const names = files.map(f => f.name)
  const order = prefer ? [prefer, ...names.filter(n => n !== prefer)] : names
  for (const name of order) {
    try {
      const raw = parseEnvFile(await readFile(botEnvPath(botsDir, name), 'utf8'))
      const token = raw.TELEGRAM_BOT_TOKEN
      if (token) return { name, token }
    } catch {
      continue
    }
  }
  return null
}

async function getMeUsername(token: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(8000) })
    const j = (await res.json()) as { ok?: boolean; result?: { username?: string } }
    return j.ok && j.result?.username ? j.result.username : null
  } catch {
    return null
  }
}

interface Sender {
  id: string
  who: string
}

// Poll getUpdates for a message carrying the code, and return its sender's
// numeric id. We do NOT advance the update offset — a peek — so we don't steal
// updates from a bot's own Telegram poller if it happens to be running.
async function pollForCode(token: string, code: string, deadlineMs: number): Promise<Sender | null> {
  while (Date.now() < deadlineMs) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?timeout=20`, {
        signal: AbortSignal.timeout(25_000),
      })
      const j = (await res.json()) as {
        ok?: boolean
        result?: Array<{ message?: { text?: string; from?: { id?: number; username?: string; first_name?: string } } }>
      }
      for (const u of j.result ?? []) {
        const text = u.message?.text ?? ''
        const from = u.message?.from
        if (from?.id && text.includes(code)) {
          return { id: String(from.id), who: from.username ? `@${from.username}` : from.first_name || String(from.id) }
        }
      }
    } catch {
      // network hiccup — keep trying until the deadline
    }
  }
  return null
}

// Merge a single key into the harness-global config, preserving the rest.
async function setGlobalConfigKey(seeyouraiHome: string, key: string, value: string): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  const existing = loadGlobalConfig(seeyouraiHome)
  existing[key] = value
  const header =
    '# seeyourai global config — non-git, machine-local settings inherited by\n' +
    '# EVERY bot. The OPERATOR (admin) identity lives here so it is set once, not\n' +
    '# repeated per bot (a per-bot setting is a setting that drifts).\n\n'
  const body = Object.entries(existing)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, header + body + '\n', { mode: 0o600 })
}

export interface AdminEnrollOpts {
  bot?: string
  timeoutMs?: number
  out?: (line: string) => void
}

export async function adminEnroll(seeyouraiHome: string, botsDir: string, opts: AdminEnrollOpts = {}): Promise<number> {
  const out = opts.out ?? (line => process.stdout.write(line + '\n'))
  const bot = await pickTelegramBot(botsDir, opts.bot)
  if (!bot) {
    out('No bot with a TELEGRAM_BOT_TOKEN found. Add a Telegram-enabled bot first, then enroll.')
    return 1
  }
  const username = await getMeUsername(bot.token)
  const code = randomBytes(3).toString('hex').toUpperCase() // 6 hex chars
  const handle = username ? `@${username}` : `your bot (${bot.name})`

  out('')
  out(`Enroll yourself as the See Your AI operator. On Telegram, DM ${handle}:`)
  out('')
  out(`    /admin ${code}`)
  out('')
  out('Waiting up to 2 minutes for that message…')
  if (existsSync(botsDirOf(seeyouraiHome)) && (await botIsRunning(bot.name))) {
    out(`(note: ${bot.name} is running — its Telegram poller may intercept the code. If enrollment`)
    out(` times out, stop it and retry, or set TELEGRAM_ADMIN_CHAT_ID in ~/.seeyourai/config by hand.)`)
  }

  const sender = await pollForCode(bot.token, code, Date.now() + (opts.timeoutMs ?? 120_000))
  if (!sender) {
    out('')
    out(`Timed out — no "/admin ${code}" message seen. Nothing was changed. Retry, or set`)
    out('TELEGRAM_ADMIN_CHAT_ID (your numeric Telegram user id) in ~/.seeyourai/config directly.')
    return 1
  }

  await setGlobalConfigKey(seeyouraiHome, 'TELEGRAM_ADMIN_CHAT_ID', sender.id)
  out('')
  out(`Admin set: ${sender.who} (id ${sender.id}) → ~/.seeyourai/config. Sending a test notification…`)

  const ok = await sendTelegram(
    bot.token,
    sender.id,
    `✅ You're now the See Your AI operator. Framework/status alerts (restarts, crash loops, push failures, stuck prompts) will come here — and only here.`,
  )
  out(ok ? 'Test notification sent — check your Telegram. Setup complete.' : '⚠️ Admin saved, but the test notification FAILED to send — check the bot token/network.')
  return ok ? 0 : 1
}

async function botIsRunning(name: string): Promise<boolean> {
  try {
    const { hasSession } = await import('../lib/system/tmux.ts')
    return await hasSession(name)
  } catch {
    return false
  }
}

export async function adminShow(seeyouraiHome: string, botsDir: string, out = (l: string) => process.stdout.write(l + '\n')): Promise<number> {
  const global = loadGlobalConfig(seeyouraiHome)
  const globalAdmin = (global.TELEGRAM_ADMIN_CHAT_ID || '').trim()

  if (!globalAdmin) {
    out('Operator (admin): NOT SET globally.')
    out('  Framework/status notifications will FAIL LOUD (log + pane) and send nothing until you enroll.')
    out('  Set it: seeyourai admin enroll')
  } else {
    // Resolve a legible name via getChat, using any bot's token.
    const bot = await pickTelegramBot(botsDir)
    let who = ''
    if (bot) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${bot.token}/getChat?chat_id=${globalAdmin}`, { signal: AbortSignal.timeout(8000) })
        const j = (await res.json()) as { ok?: boolean; result?: { username?: string; first_name?: string } }
        if (j.ok && j.result) who = j.result.username ? `@${j.result.username}` : j.result.first_name || ''
      } catch {
        // legibility is best-effort; the id is authoritative
      }
    }
    out(`Operator (admin): ${who ? `${who} ` : ''}(id ${globalAdmin}) — harness-global (~/.seeyourai/config)`)
  }

  // Per-bot overrides + which bots resolve to what.
  const declared = await readDeclared(botsDir, { sort: false, unreadable: 'skip' })
  if (declared === null) return 0
  out('')
  out('Per bot:')
  for (const { name, env } of declared) {
    const r = resolveOperator(env, seeyouraiHome)
    out(`  ${name}: ${r.chatId ? `id ${r.chatId} (${r.source})` : `⚠️ ${r.problem}`}`)
  }
  return 0
}
