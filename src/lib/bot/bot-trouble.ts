// What is wrong with a bot, in plain words, for the help banner on its page: what is wrong,
// how often it restarted and since when, the last error, and what messages may not have
// reached it. Pure: the readiness verdict (bot-readiness.ts) and what the harness already
// keeps (the watchdog's log, its channel give-up latch, the mail folders) -> a summary. The
// I/O half is commands/bot-trouble.ts; the words are troubleWords, which the page calls with
// its own clock. The page imports this file, so it imports nothing that needs a server.

import { hideCredentials } from '../access/hide-credentials.ts'

export type TroubleKind = 'crash-loop' | 'stopped' | 'login' | 'channel' | 'missing' | 'stuck' | 'usage-limit' | 'input-box'

export interface BotTrouble {
  kind: TroubleKind
  /** Restarts in this run of trouble, and when the first was. */
  restarts?: { count: number; since: string }
  /** The last error the log has, quoted short. */
  lastError?: string
  /** Channels that are not connected, by name (telegram, mail, web, …). */
  down: string[]
  /** When it went wrong, as far as the log can tell. */
  since?: string
  detail?: string
  /** Mail from other bots that was not delivered to it since then (its mail failed/ folder). */
  deadMail: number
  /** Mail waiting in its inbox, delivered once it is back. */
  waitingMail: number
  /** What to do that a restart does not do (sign in, answer a question), from the verdict. */
  fix?: { text: string; command?: string }
  /** The button: Start for a stopped bot, else Restart. */
  action: 'start' | 'restart' | 'usage'
}

export interface TroubleInput {
  /** The readiness verdict (bot-readiness.ts Readiness, written out: the page imports this file and not that one). */
  verdict: { state: 'stopped' | 'starting' | 'ready' | 'stuck' | 'asleep'; stuck?: string; detail?: string; fix?: { text: string; command?: string }; channels: { name: string; health: string }[] }
  /** The watchdog's log: the tail of it, since the session started when it runs. */
  log: string
  /** When its session started (ms); null when it is not running. */
  sessionStartedMs: number | null
  /** When the log was last written (ms): for a stopped bot, about when it stopped. */
  logWrittenMs?: number | null
  /** When the watchdog gave up restarting a channel (its latch), if it has. */
  channelGaveUpMs?: number | null
  /** When each undelivered letter arrived (ms). */
  deadMailMs: number[]
  waitingMail: number
}

interface LogLine { ms: number; text: string }

const STAMP = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\] (.*)$/

/** The log's lines that carry a time (local, as the watchdog writes them). */
export function logLines(log: string): LogLine[] {
  const out: LogLine[] = []
  for (const line of log.split('\n')) {
    const m = STAMP.exec(line)
    if (m) out.push({ ms: new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime(), text: m[7]! })
  }
  return out
}

const EXIT = /^agent exited with code (\S+)/
const FAST = /^agent exited after [\d.]+s \(fast exit #(\d+)\)/
const BOUNCE = /never spawned \(attempt (\d+)\)/

/**
 * How many times it restarted in this run of trouble, and since when. In order: the
 * watchdog's fast-exit streak (a crash loop), else its channel restarts (a channel that
 * would not start), else every exit in the log it was given.
 */
export function restartsIn(log: string): { count: number; sinceMs: number } | null {
  const lines = logLines(log)
  const streak = (re: RegExp) => {
    let last = -1
    for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i]!.text)) { last = i; break }
    if (last < 0) return null
    const count = Number(re.exec(lines[last]!.text)![1])
    // Back to #1 of this streak (each earlier line one number lower), or as far back as the log goes.
    let first = last
    let n = count
    for (let i = last - 1; i >= 0 && n > 1; i--) {
      const m = re.exec(lines[i]!.text)
      if (!m) continue
      if (Number(m[1]) >= n) break
      first = i
      n = Number(m[1])
    }
    return count > 0 ? { count, sinceMs: lines[first]!.ms } : null
  }
  const fast = streak(FAST)
  // A streak is over once an agent ran long enough: its exit has no fast-exit line after it.
  const lastExit = lines.findLastIndex(l => EXIT.test(l.text))
  const lastFast = lines.findLastIndex(l => FAST.test(l.text))
  if (fast && lastFast > lastExit) return fast
  const bounces = streak(BOUNCE)
  if (bounces) return bounces
  const exits = lines.filter(l => EXIT.test(l.text))
  return exits.length ? { count: exits.length, sinceMs: exits[0]!.ms } : null
}

/** The harness saying what it does, not an error. */
const NARRATION = /^(channel check:|launch gate|launching:|rebased|push |delivery:|auto-accepted|auto_accept|notified|started session|local changes|provider )/
const ERRORISH = /\b(error|errors|failed|failure|cannot|can't|could not|couldn't|not found|refus\w*|denied|fatal|panic|exception|invalid|expired|unauthori[sz]ed|not logged in)\b/i
/** A Telegram bot token, or anything shaped like one. */
const TOKEN = /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g
/** A piece of the launch command (the harness's own line, or the shell echoing it), wrapped or whole: not an error, unless it reads as one ("unknown option '--model'"). */
const LAUNCH_PIECE = /\(cwd=|--resume\b|\bclaude\s+--|\bautocompact\b|compact \d{5,}|--(?:channels|dangerously-\S+|mcp-config|settings|debug-file|append-system-prompt|model)\b|^launching:/i
export const QUOTE_MAX = 120

/** Short enough for a phone, with nothing secret in it. */
export function shortQuote(text: string, max = QUOTE_MAX): string {
  const one = hideCredentials(text).replace(TOKEN, '***').replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

/**
 * The last error in the log: what the agent left on its screen when it exited (the
 * watchdog writes it after the exit code, when it can read it), else the newest line that
 * reads as an error, else the last exit code (unless the watchdog ended it).
 */
export function lastErrorIn(log: string): string | undefined {
  const lines = logLines(log)
  const exit = lines.findLast(l => EXIT.test(l.text))
  // 143 is the watchdog ending it to restart it (SIGTERM): its screen then shows only its own
  // launch command, not an error.
  const ended = exit && EXIT.exec(exit.text)![1] === '143'
  const said = exit && !ended && /— on its screen: (.+)$/.exec(exit.text)?.[1]
  // The screen's last lines are joined with " / "; a launch command on it (wrapped, so cut mid-word) is not what went wrong.
  const words = said ? said.replace(/^"(.*)"$/, '$1').split(' / ').filter(w => ERRORISH.test(w) || !LAUNCH_PIECE.test(w)).join(' / ') : ''
  if (words) return shortQuote(words)
  const err = lines.findLast(l => !NARRATION.test(l.text) && !EXIT.test(l.text) && !FAST.test(l.text) && ERRORISH.test(l.text))
  if (err) return shortQuote(err.text)
  const code = exit && EXIT.exec(exit.text)![1]
  return code && !ended ? `exited with code ${code}` : undefined
}

/** Stuck on something a restart does not answer: a person has to. */
const ASKS_YOU = new Set(['login', 'first-run', 'trust', 'bypass', 'dev-channels', 'mcp-approval', 'prompt', 'claude-missing'])

/** What is wrong, or null for a bot that is fine (ready, or starting for the first time). */
export function troubleOf(i: TroubleInput): BotTrouble | null {
  const v = i.verdict
  if (v.stuck === 'usage-limit') {
    return { kind: 'usage-limit', detail: v.detail, fix: v.fix, action: 'usage', down: [], deadMail: 0, waitingMail: i.waitingMail }
  }
  const restarts = restartsIn(i.log)
  const crashing = !!restarts && FAST.test(logLines(i.log).findLast(l => EXIT.test(l.text) || FAST.test(l.text))?.text ?? '') && restarts.count >= 2
  let kind: TroubleKind
  if (v.state === 'ready') return null
  if (v.state === 'starting') {
    // Between two crashes it reads as starting.
    if (!crashing) return null
    kind = 'crash-loop'
  } else if (v.stuck === 'claude-missing') kind = 'missing'
  else if (v.state === 'stopped') kind = 'stopped'
  else if (v.stuck === 'login') kind = 'login'
  else if (v.stuck === 'exits' || crashing) kind = 'crash-loop'
  else if (v.stuck === 'channels') kind = 'channel'
  else kind = 'stuck'

  const down = v.channels.filter(c => c.health !== 'connected').map(c => c.name)
  const sinceMs =
    kind === 'stopped' ? stoppedAt(i)
      : kind === 'channel' ? restarts?.sinceMs ?? i.channelGaveUpMs ?? i.sessionStartedMs
        : restarts?.sinceMs ?? i.sessionStartedMs
  const since = sinceMs ?? null
  // Waiting on a question is not an error: whatever an earlier exit left in the log is not why. 'slow' (no prompt
  // came up) is not a question, and there the last error may say why.
  const lastError = kind === 'stuck' && v.stuck !== 'slow' ? undefined : lastErrorIn(i.log)
  return {
    kind,
    ...(restarts && kind !== 'stopped' ? { restarts: { count: restarts.count, since: new Date(restarts.sinceMs).toISOString() } } : {}),
    ...(lastError ? { lastError } : {}),
    down: kind === 'channel' || kind === 'stopped' || kind === 'crash-loop' || kind === 'login' ? down : [],
    ...(since !== null ? { since: new Date(since).toISOString() } : {}),
    deadMail: since === null ? 0 : i.deadMailMs.filter(ms => ms >= since - 1000).length,
    waitingMail: i.waitingMail,
    ...(v.stuck && ASKS_YOU.has(v.stuck) && v.fix ? { fix: v.fix } : {}),
    action: kind === 'stopped' ? 'start' : 'restart',
  }
}

/**
 * Ready, but what is typed into it is held because Claude Code's input box is not found, and the owner
 * was told (no-input-box.ts). The record's fields, written out: the page imports this file and not that one.
 */
export function inputBoxTrouble(r: { since: number; held: string[]; version?: string }, waitingMail = 0): BotTrouble {
  const what = r.held.map(h => (h === 'schedules' ? 'Its schedules' : 'Idle-clear')).join(' and ')
  return {
    kind: 'input-box',
    since: new Date(r.since).toISOString(),
    detail:
      `${what} ${r.held.length > 1 || r.held[0] === 'schedules' ? 'are' : 'is'} held: Claude Code's input box is not found on its screen (Claude Code ${r.version ?? 'version unknown'}). ` +
      'Open its terminal: answer any question on it. If it shows an ordinary empty input box, this Claude Code draws it in a way seeyourai does not read yet. Schedules due meanwhile are kept (one per schedule) and run once the box is found.',
    down: [],
    deadMail: 0,
    waitingMail,
    action: 'restart',
  }
}

/** About when a stopped bot stopped: its last exit or the watchdog's own end, else the log's last write. */
function stoppedAt(i: TroubleInput): number | null {
  const end = logLines(i.log).findLast(l => EXIT.test(l.text) || /^watchdog received SIG/.test(l.text))
  return end?.ms ?? i.logWrittenMs ?? null
}

// ---- the words ------------------------------------------------------------------------

/** Channels whose messages wait for it (its mail inbox, its web chat threads). */
const WAITS = new Set(['mail', 'web'])
const CHANNEL_WORD: Record<string, string> = { telegram: 'Telegram', mail: 'Mail', web: 'Chat', discord: 'Discord', imessage: 'iMessage' }
const channelWord = (name: string) => CHANNEL_WORD[name] ?? name.charAt(0).toUpperCase() + name.slice(1)
const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export interface TroubleWords {
  title: string
  lines: string[]
  button: string
}

/** Prompts the dashboard holds as cards for it (the oldest's tool, and how many), while it is stuck. */
export interface CardPrompts { tool: string; count: number }

/**
 * Stuck on a question that is a permission prompt the chat already shows as a card: say so, and the
 * button goes to the card (Restart would only throw the question away). Null when it is not that.
 */
export function promptWords(t: BotTrouble, p: CardPrompts | null | undefined): TroubleWords | null {
  if (t.kind !== 'stuck' || !p || p.count < 1) return null
  return {
    title: 'It is waiting for your Allow or Deny',
    lines: [`It asks to use ${p.tool}${p.count > 1 ? `, and ${p.count - 1} more` : ''}: answer on its card in the chat, or in its terminal.`],
    button: p.count > 1 ? `Answer ${p.count} prompts` : 'Answer it',
  }
}

/** The banner, in plain words. `at` writes a time the way the reader reads it ("3:14 AM", "Tue 3:14 AM"). */
export function troubleWords(bot: string, t: BotTrouble, at: (iso: string) => string): TroubleWords {
  const lost = t.down.filter(c => !WAITS.has(c)).map(channelWord)
  const names = lost.length ? lost : t.down.map(channelWord)
  const title = {
    'crash-loop': 'It keeps crashing',
    stopped: 'It is stopped',
    login: 'It is not signed in to Claude',
    channel: names.length ? `${and(names)} ${names.length === 1 ? 'is' : 'are'} not connected` : 'A channel is not connected',
    missing: 'Claude Code is not installed',
    stuck: 'It is waiting for you',
    'usage-limit': 'Claude plan limit reached',
    'input-box': 'Nothing is typed into it: its input box is not found',
  }[t.kind]

  const lines: string[] = []
  if (t.detail) lines.push(t.detail)
  if (t.restarts) {
    const still = t.kind === 'channel' ? ' and is still not connected' : t.kind === 'crash-loop' ? ' and keeps stopping' : ''
    lines.push(`It restarted ${t.restarts.count === 1 ? 'once' : `${t.restarts.count} times`} since ${at(t.restarts.since)}${still}.`)
  } else if (t.kind === 'stopped' && t.since) lines.push(`It stopped at ${at(t.since)}.`)
  if (t.lastError) lines.push(`Last error: “${t.lastError}”`)
  if (t.fix) lines.push(t.fix.text)
  const from = t.since ? ` since ${at(t.since)}` : ''
  if (lost.length) lines.push(`${and(lost)} messages sent to it${from} may not have reached it.`)
  if (t.deadMail) lines.push(`${plural(t.deadMail, 'letter')} from other agents ${t.deadMail === 1 ? 'was' : 'were'} not delivered.`)
  if (t.waitingMail) lines.push(`${plural(t.waitingMail, 'letter')} ${t.waitingMail === 1 ? 'is' : 'are'} waiting, and will reach it once it is back.`)
  return { title, lines, button: t.action === 'usage' ? 'View usage' : t.action === 'start' ? `Start ${bot}` : `Restart ${bot}` }
}
