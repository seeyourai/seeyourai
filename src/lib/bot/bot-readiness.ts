// Is a bot really up, or what is it stuck on? Pure: what was observed -> a verdict.
// The I/O half is commands/bot-ready.ts.

import type { ChannelState } from '../channels/channel-status.ts'
import { parseMenu } from './menu.ts'
import { analyzePrompt, inputBox } from './prompt-detect.ts'
import { trustDialogHint } from './trust-dialog.ts'
import { showsTurn } from '../claude/turn.ts'
import { SAYS_NOT_SIGNED_IN, signInFix } from '../claude/sign-in.ts'
import { exitsIn, lastWords, quoted } from './last-exit.ts'
import { formatLocal, type AlertClock } from '../claude/auth-health.ts'

export type StuckKind =
  | 'claude-missing'
  | 'first-run'
  | 'login'
  | 'trust'
  | 'bypass'
  | 'dev-channels'
  | 'mcp-approval'
  | 'prompt'
  | 'exits'
  | 'channels'
  | 'slow'
  | 'usage-limit'

export interface Readiness {
  /** asleep: put to sleep when idle (commands/idle-sleep.ts); its session waits to launch it again. */
  state: 'stopped' | 'starting' | 'ready' | 'stuck' | 'asleep'
  stuck?: StuckKind
  /** One plain sentence. */
  detail: string
  /** What to do about it, when stuck. */
  fix?: { text: string; command?: string }
}

export function usageLimitReadiness(resetsAt: string | null, clock: AlertClock) {
  const until = resetsAt ? formatLocal(resetsAt, clock) : 'the limit resets'
  return {
    state: 'stuck',
    stuck: 'usage-limit',
    detail: `Out of its Claude plan until ${until}. Messages and schedules may fail until then.`,
    fix: { text: 'This clears on its own. See Usage for plan limits.' },
  } satisfies Readiness
}

export interface Observed {
  bot: string
  sessionUp: boolean
  /** Seconds since the session was started; null = unknown. */
  ageSec: number | null
  /** The command BOT_CMD runs, when this process cannot find it. */
  missingBinary?: string
  /** The visible pane, captured with escapes; null = unreadable. */
  pane: string | null
  /** What must be running for messages to arrive. */
  channels: Pick<ChannelState, 'name' | 'health'>[]
  /** The harness log since the session started. */
  log: string
}

/** The watchdog answers the trust and channel dialogs itself in its first 20 seconds. */
const ANSWERED_WITHIN_SEC = 35
/** Bots start 15 seconds apart, so a launch can wait its turn. */
const SLOW_AFTER_SEC = 120
/** A channel server takes a few seconds after the session is up. */
const CHANNELS_AFTER_SEC = 75

const ESC = /\x1b\[[0-9;:?]*[A-Za-z]/g
// Its own line or the footer: a bot may write about being logged out.
const NOT_LOGGED_IN = /^\s*[⎿⏺]?\s*(Not logged in|Login expired|Invalid API key|OAuth token (has been )?revoked)\s*·\s*(Please )?run \/login\b[^.]{0,30}$/i
const LOGIN_SCREEN = /Select login method|Paste code here if prompted|Claude account with subscription/
const THEME = /^\s*(Choose the text style that looks best with your terminal|Let's get started\.)\s*$/m
const NOTES = /^\s*Security notes:\s*$/m
/** What a conversation draws: its marks, or a turn. */
const TALK = /^\s*[⏺●⎿]/m
const BYPASS = /Bypass Permissions mode/
const MCP_NEW = /New MCP servers? found in \.mcp\.json|MCP servers? found in this project/

/** Claude Code's first-run screens: they stand alone, and end in the theme's menu or in "Press Enter". Not text that quotes them. */
export function firstRunScreen(plain: string): 'theme' | 'notes' | null {
  if (TALK.test(plain) || showsTurn(plain) || asksForTool(plain)) return null
  const menu = parseMenu(plain)
  if (menu && THEME.test(plain) && menu.rows.some(r => /^(\d+\.\s+)?(Dark|Light) mode$/.test(r))) return 'theme'
  if (!menu && NOTES.test(plain) && /^\s*Press Enter to continue\W*$/.test(plain.split('\n').filter(l => l.trim()).at(-1) ?? '')) return 'notes'
  return null
}

/** A question about one action of a bot at work. */
export const asksForTool = (plain: string): boolean => {
  const p = analyzePrompt(plain)
  return p.blocked && (p.kind === 'tool-permission' || p.kind === 'computer-use-access')
}

export function classify(o: Observed): Readiness {

  const stuck = (kind: StuckKind, detail: string, fix: Readiness['fix']): Readiness => ({ state: 'stuck', stuck: kind, detail, fix })
  const answer = (text: string) => ({ text, command: `seeyourai agent attach ${o.bot}` })
  const pane = o.pane ?? ''
  const plain = pane.replace(ESC, '')
  const lines = plain.split('\n').filter(l => l.trim())
  const box = inputBox(pane).state
  const age = o.ageSec

  if (o.missingBinary && box === 'absent') {
    return {
      state: o.sessionUp ? 'stuck' : 'stopped',
      stuck: 'claude-missing',
      detail: `'${o.missingBinary}' is not installed, or not where agents look for it.`,
      fix: { text: 'Install Claude Code, then start the agent again.', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
    }
  }
  if (!o.sessionUp) return { state: 'stopped', detail: 'It is not running.' }

  // Screens that replace the input box. A bot that merely talks about one has its box.
  if (box === 'absent') {
    if (firstRunScreen(plain)) {
      return stuck('first-run', 'Claude Code is asking its first-run questions (theme, login).', {
        text: 'Run Claude Code once in a terminal on this machine, answer its questions, leave with /exit, then restart the agent.',
        command: 'claude',
      })
    }
    if (LOGIN_SCREEN.test(plain)) return notLoggedIn(o.bot)
    if (BYPASS.test(plain) && /Yes, I accept|No, exit/.test(plain)) {
      return stuck('bypass', 'Claude Code asks you to accept that this agent runs without permission prompts. That is yours to answer, once per machine.', {
        text: 'Open its terminal, read the warning, and choose "Yes, I accept".',
        command: `seeyourai agent attach ${o.bot}`,
      })
    }
    if (trustDialogHint(plain)) {
      if (age !== null && age < ANSWERED_WITHIN_SEC) return { state: 'starting', detail: 'Answering "do you trust this folder?".' }
      return stuck('trust', 'Claude Code asks whether to trust the agent\'s folder.', answer('Open its terminal and choose "Yes, I trust this folder".'))
    }
    const prompt = analyzePrompt(plain)
    if (prompt.blocked && prompt.kind === 'dev-channels') {
      if (age !== null && age < ANSWERED_WITHIN_SEC) return { state: 'starting', detail: 'Answering the development-channels question.' }
      return stuck('dev-channels', 'Claude Code asks whether to load the message channels.', answer('Open its terminal and press Enter to confirm.'))
    }
    if (MCP_NEW.test(plain)) return stuck('mcp-approval', 'Claude Code asks whether to use the servers in the agent\'s .mcp.json.', answer('Open its terminal and approve them.'))
    if (prompt.blocked) return stuck('prompt', 'It is waiting for an answer to a question on its screen.', answer('Open its terminal and answer it.'))
  }
  if (lines.slice(-14).some(l => NOT_LOGGED_IN.test(l))) return notLoggedIn(o.bot)

  const { codes: exits, said: logged } = exitsIn(o.log)
  if (exits.at(-1) === '127' && box === 'absent') {
    return stuck('claude-missing', 'Its launch command could not be found.', { text: 'Install Claude Code, then restart the agent.', command: `seeyourai agent restart ${o.bot}` })
  }
  if (exits.length >= 2 && box === 'absent') {
    // Its words as it ended: in the log line, else still on the screen between launches.
    const said = logged ?? lastWords(plain)
    if (said && SAYS_NOT_SIGNED_IN.test(said)) return notLoggedIn(o.bot)
    const keeps = `Claude Code keeps exiting (${exits.length} times, last with code ${exits.at(-1)}).`
    return said
      ? stuck('exits', `${keeps} ${quoted(said)}`, { text: 'Fix what it says, then restart it.', command: `seeyourai agent restart ${o.bot}` })
      : stuck('exits', `${keeps} It left nothing on its screen.`, { text: 'Its log may say why.', command: `seeyourai agent logs ${o.bot}` })
  }

  const up = box !== 'absent' || showsTurn(plain)
  const down = o.channels.filter(c => c.health !== 'connected')
  if (up && !down.length) return { state: 'ready', detail: 'It is running and can be reached.' }
  if (up) {
    const unknown = down.every(c => c.health === 'unknown')
    const names = down.map(c => c.name).join(' and ')
    if (age !== null && age < CHANNELS_AFTER_SEC) return { state: 'starting', detail: `Claude Code is up; waiting for ${names}.` }
    if (unknown) return stuck('channels', `It is running, but whether ${names} is connected could not be checked.`, { text: 'Look again in a moment.', command: `seeyourai agent status ${o.bot}` })
    // One that was up in this session and went away says so, from the watchdog's own log line (channel-watch.ts).
    const lost = down.flatMap(c => {
      const at = [...o.log.matchAll(new RegExp(`channel check: ${c.name} went away mid-session \\(last seen (\\d\\d:\\d\\d)\\)`, 'g'))].at(-1)?.[1]
      return at ? [`${c.name} (last seen ${at})`] : []
    })
    if (lost.length) {
      return stuck('channels', `It is running, but ${lost.join(' and ')} started and then stopped, so messages there do not reach it. Claude Code does not start it again; ${/NOT restarting again/.test(o.log.slice(o.log.lastIndexOf('went away mid-session'))) ? 'seeyourai stopped restarting it after too many tries' : 'it is restarted when it is next idle'}.`, {
        text: 'Restart it.', command: `seeyourai agent restart ${o.bot}`,
      })
    }
    return stuck('channels', `It is running, but ${names} is not connected, so messages there do not reach it.`, {
      text: 'Restart it; if that does not help, its /mcp screen says why.', command: `seeyourai agent restart ${o.bot}`,
    })
  }
  if (!/launching:/.test(o.log) && (age === null || age < SLOW_AFTER_SEC)) {
    return { state: 'starting', detail: /launch gate: waiting/.test(o.log) ? 'Waiting its turn: agents start 15 seconds apart.' : 'Its session is starting.' }
  }
  if (age === null || age < SLOW_AFTER_SEC) return { state: 'starting', detail: 'Claude Code is starting.' }
  return stuck('slow', 'Its session is running, but Claude Code\'s prompt is not on its screen.', answer('Open its terminal to see what it shows.'))
}

/**
 * A bot on another agent tool than Claude Code (Antigravity, lib/harness/antigravity.ts). Its
 * screen is not Claude Code's, so none of the screen rules above apply, and its hooks only run
 * once it has a message: a running session is as much as can be said, unless it keeps exiting
 * or shows one of the tool's own questions (trust, terms, sign-in), which only a person answers.
 */
export function classifyOtherTool(o: Pick<Observed, 'bot' | 'sessionUp' | 'missingBinary' | 'log'> & { label: string; ownScreen?: { kind: 'trust' | 'login' | 'first-run' | 'prompt'; says: string } | null }): Readiness {
  if (o.missingBinary) {
    return { state: o.sessionUp ? 'stuck' : 'stopped', stuck: 'claude-missing', detail: `'${o.missingBinary}' is not installed, or not where agents look for it.`, fix: { text: `Install ${o.label}, then start the agent again.` } }
  }
  if (!o.sessionUp) return { state: 'stopped', detail: 'It is not running.' }
  // One of the tool's own screens that waits for a person (lib/harness/antigravity.ts agyScreenOf): nothing reaches it until it is answered.
  if (o.ownScreen) {
    return { state: 'stuck', stuck: o.ownScreen.kind, detail: `${o.ownScreen.says} Messages wait until you answer it; seeyourai does not.`, fix: { text: 'Open its terminal and answer it.', command: `seeyourai agent attach ${o.bot}` } }
  }
  const { codes: exits, said } = exitsIn(o.log)
  if (exits.length >= 2) {
    const keeps = `${o.label} keeps exiting (${exits.length} times, last with code ${exits.at(-1)}).`
    return { state: 'stuck', stuck: 'exits', detail: said ? `${keeps} ${quoted(said)}` : keeps, fix: { text: 'Open its terminal to see what it shows.', command: `seeyourai agent attach ${o.bot}` } }
  }
  return { state: 'ready', detail: `It is running. Of ${o.label}'s screen, only its own trust, terms and sign-in questions are read: if messages get no answer, open its terminal.` }
}

function notLoggedIn(bot: string): Readiness {
  return {
    state: 'stuck',
    stuck: 'login',
    detail: 'Claude Code is not logged in.',
    fix: signInFix(`Then restart it: seeyourai agent restart ${bot}`),
  }
}

/** The log lines at or after `sinceMs` (they start with a local `[YYYY-MM-DD HH:MM:SS]`). */
export function logSince(text: string, sinceMs: number | null): string {
  if (sinceMs === null) return text
  const out: string[] = []
  let keep = false
  for (const line of text.split('\n')) {
    const m = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\] /.exec(line)
    if (m) keep = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime() >= sinceMs - 1000
    if (keep) out.push(line)
  }
  return out.join('\n')
}
