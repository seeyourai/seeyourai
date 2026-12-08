// Why an agent exited, in its own words: the last lines on its screen when it ended. The
// watchdog puts them in its log line (`agent exited with code 1 — on its screen: …`), and
// `bot status`, the dashboard's verdict (bot-readiness.ts) and the crash-loop alert all read
// them back from there. Pure.

import { SAYS_NOT_SIGNED_IN, SIGN_IN_LINE } from '../claude/sign-in.ts'

const ESC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;:?<=>]*[ -/]*[@-~]|\x1b[()#][0-9A-Za-z]|\x1b[=>78DEHMNOZc]/g
/** The watchdog's own lines. */
const LOG_LINE = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /
/** Rules, boxes, blocks and prompts: the frame, not words. */
const FRAME = /^[\s\u2500-\u25ff·•…>❯$#%*+=_~|.:-]*$/
/** Said on every exit, so it says nothing about this one. */
const ALWAYS = /^(Resume this session with|To resume this conversation)\b/i
const MAX = 240
const SAID = ' — on its screen: '

/** The last lines worth quoting on a screen, joined with " / "; null = none. */
export function lastWords(screen: string | null | undefined, lines = 3): string | null {
  if (!screen) return null
  const words = screen.replace(ESC, '').split(/\r?\n/)
    .map(l => l.replace(/^[\s│┃|]+|[\s│┃|]+$/g, '').replace(/\s+/g, ' '))
    .filter(l => l && !LOG_LINE.test(l) && !FRAME.test(l) && !ALWAYS.test(l) && /[A-Za-z]{2}/.test(l))
  if (!words.length) return null
  const said = words.slice(-lines).join(' / ')
  return said.length > MAX ? `…${said.slice(-(MAX - 1))}` : said
}

/** The watchdog's log line for an exit. */
export const exitLine = (code: number | string, said: string | null): string => `agent exited with code ${code}${said ? `${SAID}${said}` : ''}`

/** How the watchdog's log line starts for a launch that started no agent (a provider bot that may not launch). */
export const NO_AGENT = 'no agent was started'

/**
 * The exits in a log, oldest first, and what was on the screen at the last one. Only those
 * after the last launch that started no agent: an exit before it is not why it is down now.
 */
export function exitsIn(log: string): { codes: string[]; said: string | null } {
  let codes: string[] = []
  let said: string | null = null
  for (const m of log.matchAll(new RegExp(`agent exited with code (\\S+)(.*)$|${NO_AGENT}`, 'gm'))) {
    if (m[1] === undefined) {
      codes = []
      said = null
      continue
    }
    codes.push(m[1])
    said = m[2]!.startsWith(SAID) ? m[2]!.slice(SAID.length).trim() || null : null
  }
  return { codes, said }
}

/** The words, as a sentence. */
export const quoted = (said: string): string => `It said: "${said}".`

/** At this many fast exits in a row the operator is told, once a streak. */
export const CRASH_ALERT_AT = 3

/** The crash-loop alert, or null when this exit is not the one to tell. */
export function crashLoopAlert(bot: string, fastExits: number, said: string | null): string | null {
  if (fastExits !== CRASH_ALERT_AT) return null
  const words = said ? quoted(said) : `Nothing was left on its screen; its log: seeyourai agent logs ${bot}`
  const fix = said && SAYS_NOT_SIGNED_IN.test(said)
    ? `Claude is not signed in. To sign in, ${SIGN_IN_LINE}; then: seeyourai agent restart ${bot}`
    : `Fix what it says, then: seeyourai agent restart ${bot}`
  return `🛑 ${bot}: Claude Code keeps exiting (${fastExits} times in a row, each within a minute of starting). ${words}\nIt is started again after a growing pause. ${fix}`
}
