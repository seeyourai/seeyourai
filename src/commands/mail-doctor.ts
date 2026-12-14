// `seeyourai mail doctor`: an ACTIVE self-test of mail delivery.
//
// The probe is inert (MAIL-PROBE-DO-NOT-ACT, from a synthetic `mail-doctor` sender, cleaned
// up) and asks for no ack, which the channel tells bots not to send. So silence is not
// scored. Signals, most reliable first:
//   1. TRANSCRIPT: an injected message is recorded there with its
//      `<channel … id="<nonce>">` envelope and a timestamp. Proof, with no cooperation.
//   2. CONFIG: does BOT_CMD load mail as a channel
//      (--dangerously-load-development-channels server:mail) or only as a tool server,
//      which DRAINS mail but can never inject it?
//   3. DRAIN: inbox → seen proves a live reader.
//   4. PANE: the nonce on the screen, when no transcript is found. Its absence proves
//      nothing.
//
// The agent sees an injected message only at its next turn, so a busy bot is ok-queued.

import { seenDirs } from '../lib/channels/mail-seen.ts'
import { existsSync, mkdirSync, readdirSync, unlinkSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { expandTilde } from '../lib/core/paths.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredFiles, sessionOf } from '../lib/bot/bot-roster.ts'
import { declaredProjectsRoot } from '../lib/bot/provider.ts'
import { hasSession, capturePane, panePids } from '../lib/system/tmux.ts'
import { activeTranscript, fileSize, scanInjection } from '../lib/claude/transcript.ts'
import { checkOwnership, type OwnershipVerdict } from '../lib/channels/mail-ownership.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { AGENT_INBOX } from '../lib/harness/antigravity.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { sleep } from '../lib/system/proc.ts'
import { showsTurn } from '../lib/claude/turn.ts'

const PROBE_TAG = 'MAIL-PROBE-DO-NOT-ACT'
const DOCTOR_SENDER = 'mail-doctor'

export type DoctorVerdict = 'ok' | 'ok-queued' | 'unconfirmed' | 'swallowed' | 'not-draining' | 'no-reader' | 'not-running' | 'foreign-reader'
export type InjectedVia = 'transcript' | 'pane' | null

export interface DoctorResult {
  bot: string
  verdict: DoctorVerdict
  /** launch command loads mail as a real channel (vs tool server). */
  channel: boolean
  /** write → moved to seen/ (a live reader consumed it), ms. */
  drainMs: number | null
  /** write → surfaced in the live session (transcript or pane), ms. */
  injectMs: number | null
  injectedVia: InjectedVia
  busy: boolean
  /** who owns the mailbox — see src/lib/channels/mail-ownership.ts. */
  ownership: OwnershipVerdict | null
  detail: string
}

// The verdict. Injection proves delivery; a missing one is never by itself a failure (the bot
// may be mid-turn). "swallowed" comes only from CONFIG.
export function classifyProbe(o: {
  running: boolean
  channel: boolean
  presenceFresh: boolean
  drained: boolean
  injected: boolean
  busy: boolean
  /** the agent is sitting on unsubmitted text in its prompt — injected mail
   * queues behind it and is not processed until that clears. */
  pendingInput?: boolean
  /** a LIVE process outside this bot's session owns the mailbox. Tri-state:
   * undefined = could not be determined, and must never fail a bot. */
  foreignReader?: boolean
}): { verdict: DoctorVerdict; detail: string } {
  if (!o.running) return { verdict: 'not-running', detail: 'no live session — start it with `seeyourai agent run <agent>`' }

  // 1) Definitive: the probe reached the agent's context (seen in the transcript).
  if (o.injected) return { verdict: 'ok', detail: 'real-time delivery PROVEN — the probe reached the live session (recorded in its transcript)' }

  // 2) Config-certain swallow: no channel flag ⇒ mail is (at most) a tool
  //    server. It can drain mail but can NEVER inject it into the agent.
  if (!o.channel) {
    if (o.drained || o.presenceFresh) {
      return {
        verdict: 'swallowed',
        detail: 'loaded as a TOOL SERVER, not a channel (no `--dangerously-load-development-channels server:mail`). It DRAINS mail but never delivers it to the agent — this agent SILENTLY SWALLOWS mail. Fix: add the channel flag to BOT_CMD.',
      }
    }
    return { verdict: 'no-reader', detail: 'no mail channel flag and no live reader — mail lands in the inbox and sits. This agent cannot receive mail.' }
  }

  // 3) A LIVE process outside this session owns the mailbox and destroys its mail. Before
  //    the drain checks: a hijacked mailbox does drain, so it looks healthy.
  if (o.foreignReader === true) {
    return {
      verdict: 'foreign-reader',
      detail:
        'MAILBOX HIJACKED — a live process that is NOT part of this agent\'s session is draining this inbox. ' +
        'It claims mail and delivers it nowhere, so mail is silently DESTROYED while every surface looks healthy. ' +
        'Usually an orphaned mail server from a dead session (reparented to launchd). ' +
        'Run `seeyourai mail doctor` detail for the pid, verify with ps, then kill it.',
    }
  }

  // 4) Channel configured — is it actually alive and consuming?
  if (!o.drained) {
    return o.presenceFresh
      ? { verdict: 'not-draining', detail: 'channel configured and a reader heartbeat is fresh, but the probe never left the inbox — it is NOT draining. Reader may be wedged; check `seeyourai agent peek`.' }
      : { verdict: 'no-reader', detail: 'channel configured but no live reader (stale/absent heartbeat, probe not drained) — mail would pile up. Is the session actually running the channel?' }
  }

  // 4) Drained but not yet injected into a processed turn. Two ordinary,
  //    non-broken reasons — report each honestly rather than as a failure:
  if (o.busy) return { verdict: 'ok-queued', detail: 'channel loaded, probe drained; agent is mid-turn, so it enters the view at the next turn boundary — real-time INTO the channel, turn-gated INTO the session' }
  if (o.pendingInput) return { verdict: 'ok-queued', detail: 'channel loaded, probe drained; the agent is holding UNSUBMITTED input in its prompt, so the probe is queued behind it and will process once that clears. Mail receive is fine — the session is just parked at the keyboard.' }

  // 5) Drained, a channel, idle, but not seen in the window: inconclusive.
  return {
    verdict: 'unconfirmed',
    detail: 'channel loaded and probe drained (a live reader consumed it), but not seen in the session within the window — inconclusive (transcript unreadable, or the agent is between turns). Check with `seeyourai agent peek <agent>`.',
  }
}

interface BotTarget {
  name: string
  session: string
  channel: boolean
  botDir: string | null
  /** Set when the bot keeps its transcripts outside the default config dir. */
  projects?: string
  /** Its tool has no channel notifications: its channel servers hand messages to this folder. */
  hookInbox?: string
}

// Does this bot's launch command load mail AS A CHANNEL? That flag is the
// difference between real delivery and silent swallow — the reliable predictor.
export function cmdLoadsMailChannel(botCmd: string | undefined): boolean {
  if (!botCmd) return false
  return /load-development-channels[^\n]*\bserver:mail\b/.test(botCmd)
}

async function localBots(botsDir: string): Promise<BotTarget[]> {
  const out: BotTarget[] = []
  for (const { name, envPath } of (await declaredFiles(botsDir, { sort: true })) ?? []) {
    let session = name
    let channel = false
    let botDir: string | null = null
    let projects: string | undefined
    let hookInbox: string | undefined
    try {
      const env = parseEnvFile(await readFile(envPath, 'utf8'))
      session = sessionOf(name, env)
      channel = cmdLoadsMailChannel(env.BOT_CMD)
      botDir = expandTilde(env.BOT_DIR || join(dirname(botsDir), 'checkouts', name))
      projects = declaredProjectsRoot(env, dirname(botsDir), name)
      // Every tool but Claude Code takes messages by hook delivery (lib/bot/config.ts, apply*Env).
      if (harnessOf(env).harness.kind !== 'claude-code') hookInbox = join(botDir, '.watchdog', AGENT_INBOX)
    } catch {
      /* default to the name, no channel, no transcript */
    }
    out.push({ name, session, channel, botDir, projects, ...(hookInbox ? { hookInbox } : {}) })
  }
  return out
}

function mailDirOf(seeyouraiHome: string): string {
  return expandTilde(process.env.BOT_MAIL_DIR || join(seeyouraiHome, 'mail'))
}

// A fresh presence heartbeat (< freshMs) means a live channel process is running.
function presenceFresh(mailDir: string, bot: string, freshMs = 90_000): boolean {
  try {
    const p = JSON.parse(readFileSync(join(mailDir, bot, 'presence.json'), 'utf8')) as { ts?: string }
    return !!p.ts && Number.isFinite(Date.parse(p.ts)) && Date.now() - Date.parse(p.ts) < freshMs
  } catch {
    return false
  }
}

// Is there UNSUBMITTED text in the prompt (`❯ <text>` above the permissions footer)? An
// injected message then waits behind it. A heuristic: it only EXPLAINS a non-injection.
export function paneHasPendingInput(pane: string): boolean {
  const lines = pane.split('\n')
  const footer = lines.findIndex(l => /bypass permissions|shift\+tab to cycle|to interrupt/i.test(l))
  const scan = footer >= 0 ? lines.slice(Math.max(0, footer - 4), footer) : lines.slice(-5)
  return scan.some(l => /^\s*[❯>]\s+\S/.test(l) && !/^\s*[❯>]\s+$/.test(l))
}

export interface ProbeOpts {
  timeoutMs?: number
  pollMs?: number
  mailDir?: string
  now?: () => number
}

function probeBody(nonce: string): string {
  return [
    `${PROBE_TAG} ${nonce} — automated harness health check confirming real-time mail delivery is working.`,
    'No action is needed and no reply is expected; you may ignore it.',
    '(The harness confirms delivery from the session record itself, not from any reply — so there is nothing for you to do.)',
  ].join(' ')
}

// Probe one bot and classify. Cleans the probe up regardless of outcome.
async function probeBot(
  seeyouraiHome: string,
  target: BotTarget,
  opts: ProbeOpts = {},
): Promise<DoctorResult> {
  const mailDir = opts.mailDir ?? mailDirOf(seeyouraiHome)
  const timeoutMs = opts.timeoutMs ?? 15_000
  const pollMs = opts.pollMs ?? 400
  const now = opts.now ?? (() => Date.now())
  const dir = join(mailDir, target.name)
  const inbox = join(dir, 'inbox')
  const seen = join(dir, 'seen')

  const running = await hasSession(target.session)
  if (!running) {
    const { verdict, detail } = classifyProbe({ running: false, channel: target.channel, presenceFresh: false, drained: false, injected: false, busy: false })
    return { bot: target.name, verdict, channel: target.channel, drainMs: null, injectMs: null, injectedVia: null, busy: false, ownership: null, detail }
  }

  // Read before the probe, so the answer does not race with our own write.
  const ownership = await checkOwnership(mailDir, target.name, await panePids(target.session), { hookInbox: target.hookInbox })

  // The size BEFORE the probe: only bytes appended after it are scanned.
  const transcript = target.botDir ? activeTranscript(target.botDir, target.projects) : null
  const transcriptOffset = transcript ? fileSize(transcript) : 0

  const nonce = randomBytes(6).toString('hex')
  const body = probeBody(nonce)
  const rec = {
    from: DOCTOR_SENDER,
    to: target.name,
    subject: 'mail doctor health check',
    body,
    text: body,
    id: nonce,
    ts: new Date().toISOString(),
    hops: 1,
    conversation_id: `probe-${nonce}`,
  }
  mkdirSync(inbox, { recursive: true })
  const fname = `${Date.now()}-${nonce}.json`
  const start = now()
  writeFileAtomicSync(join(inbox, fname), JSON.stringify(rec))

  let drainMs: number | null = null
  let injectMs: number | null = null
  let injectedVia: InjectedVia = null
  let busy = false
  let pendingInput = false
  const deadline = start + timeoutMs
  while (now() < deadline && injectMs === null) {
    await sleep(pollMs)
    if (drainMs === null && existsSync(join(seen, `${nonce}.json`))) drainMs = now() - start
    // Primary: transcript (precise, cooperation-free).
    if (transcript) {
      const { ts } = scanInjection(transcript, nonce, transcriptOffset)
      if (ts) {
        const t = Date.parse(ts)
        injectMs = Number.isFinite(t) ? Math.max(0, t - start) : now() - start
        injectedVia = 'transcript'
      }
    }
    // Read the pane for busy/pending-input state (and as the injection fallback
    // when the transcript couldn't be located).
    if (injectMs === null) {
      const pane = (await capturePane(target.session, { scrollbackLines: 400 })) ?? ''
      if (!transcript && pane.includes(nonce)) {
        injectMs = now() - start
        injectedVia = 'pane'
      }
      busy = showsTurn(pane, { spinner: false })
      pendingInput = paneHasPendingInput(pane)
    }
  }

  const { verdict, detail } = classifyProbe({
    running: true,
    channel: target.channel,
    presenceFresh: presenceFresh(mailDir, target.name),
    drained: drainMs !== null,
    injected: injectMs !== null,
    busy,
    pendingInput,
    foreignReader: ownership.verdict === 'foreign' ? true : ownership.verdict === 'undetermined' ? undefined : false,
  })

  cleanupProbe(dir, nonce)
  // A hijack verdict is only actionable with the offending pid, so carry the
  // ownership detail (which names it) rather than the generic advice.
  const finalDetail = verdict === 'foreign-reader' ? ownership.detail : detail
  return { bot: target.name, verdict, channel: target.channel, drainMs, injectMs, injectedVia, busy, ownership: ownership.verdict, detail: finalDetail }
}

// Remove the probe from wherever it ended up — seen/, inbox/, failed/.
function cleanupProbe(dir: string, nonce: string): void {
  for (const sub of ['seen', 'inbox', 'failed']) {
    // seen/ also has YYYY-MM/ folders (lib/channels/mail-seen.ts).
    for (const d of sub === 'seen' ? seenDirs(join(dir, sub)) : [join(dir, sub)]) {
      try {
        for (const f of readdirSync(d)) {
          if (f.includes(nonce)) {
            try { unlinkSync(join(d, f)) } catch {}
          }
        }
      } catch {}
    }
  }
}

export async function mailDoctor(
  seeyouraiHome: string,
  botsDir: string,
  opts: { bot?: string } & ProbeOpts = {},
): Promise<DoctorResult[]> {
  const targets = (await localBots(botsDir)).filter(t => !opts.bot || t.name === opts.bot)
  const out: DoctorResult[] = []
  for (const t of targets) {
    out.push(await probeBot(seeyouraiHome, t, opts))
  }
  return out
}

const ICON: Record<DoctorVerdict, string> = {
  ok: '✅',
  'ok-queued': '✅',
  unconfirmed: '⚠️ ',
  swallowed: '❌',
  'not-draining': '❌',
  'no-reader': '⚠️ ',
  'not-running': '·',
  'foreign-reader': '❌',
}

// Headline latency: the injection (real, transcript-precise) if we saw it, else
// the drain — labelled so "real-time" is always a measured, attributed number.
function latencyNote(r: DoctorResult): string {
  if (r.injectMs != null) return ` (in-session in ${(r.injectMs / 1000).toFixed(1)}s${r.injectedVia === 'pane' ? ', via pane' : ''})`
  if (r.drainMs != null) return ` (drained in ${(r.drainMs / 1000).toFixed(1)}s)`
  return ''
}

export function formatDoctor(results: DoctorResult[]): string {
  const lines: string[] = []
  for (const r of results) {
    lines.push(`${ICON[r.verdict]} ${r.bot.padEnd(20)} ${r.verdict}${latencyNote(r)}`)
    lines.push(`     ${r.detail}`)
  }
  return lines.join('\n')
}
