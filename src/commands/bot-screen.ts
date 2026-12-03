// What Claude Code asks a bot's owner before it starts (theme, the bypass-permissions
// warning, …), shown in its own words, and answered by the person's own tap: the same
// keys they would press in its terminal. Nothing is answered for them, no file is
// edited, and a key is pressed only while the screen is the one they saw.

import { createHash } from 'node:crypto'
import { asksForTool, firstRunScreen, type StuckKind } from '../lib/bot/bot-readiness.ts'
import { parseMenu, type Menu } from '../lib/bot/menu.ts'
import { sleep as realSleep } from '../lib/system/proc.ts'
import { capturePane, sendKey } from '../lib/system/tmux.ts'
import type { DeclaredBot } from './bot-lifecycle.ts'
import { botNow, type BotNow, type ReadyDeps } from './bot-ready.ts'

export interface ScreenDeps {
  ready?: ReadyDeps
  capture?: (session: string) => Promise<string | null>
  key?: (session: string, key: 'Up' | 'Down' | 'Enter') => Promise<void>
  sleep?: (ms: number) => Promise<void>
}

/** Runs it while nothing else presses keys there; null = something else does. */
export type Hold = <T>(fn: () => Promise<T>) => Promise<T | null>

export interface BotScreen {
  stuck: NonNullable<BotNow['stuck']>
  detail: string
  /** Its screen, as it is. */
  text: string
  /** Changes when the question does. */
  id: string
  rows?: string[]
  enter?: boolean
}

export class ScreenError extends Error {}

/** Claude Code's own startup questions, by an answer each of them has. Anything else is answered in the terminal. */
const ANSWERABLE: Partial<Record<StuckKind, RegExp>> = {
  'first-run': /^Dark mode$/,
  trust: /^Yes, (I trust this folder|proceed)$/,
  bypass: /^Yes, I accept$/,
  'dev-channels': /^I am using this for local development$/,
  'mcp-approval': /^Use this MCP server$/,
}

const trimmed = (pane: string) => pane.split('\n').map(l => l.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '').slice(-6000)
const unnumbered = (row: string) => row.replace(/^\d+\.\s+/, '')
const look = (bot: DeclaredBot, d: ScreenDeps) => (d.capture ?? (s => capturePane(s)))(bot.session)

interface Question { id: string; menu: Menu | null; enter: boolean }
/** The question on this screen, if it is the kind that can be answered here; its id is the same wherever the cursor is. */
function question(stuck: StuckKind, pane: string): Question | null {
  const answer = ANSWERABLE[stuck]
  if (!answer || asksForTool(pane)) return null
  const menu = parseMenu(pane)
  const first = firstRunScreen(pane)
  if ((stuck === 'first-run') !== (first !== null)) return null
  if (menu ? !menu.rows.some(r => answer.test(unnumbered(r))) : first !== 'notes') return null
  // The theme screen moves and previews as the cursor does: its rows are its id. Any other is all of its text.
  const what = first === 'theme' ? `theme\n${menu!.rows.join('\n')}` : `${stuck}\n${trimmed(pane).replace(/❯/g, ' ').replace(/[ \t]+/g, ' ')}`
  return { id: createHash('sha256').update(what).digest('hex').slice(0, 16), menu, enter: !menu }
}

/** What it is stuck on, when that is a question that can be answered; else null. */
export async function botScreen(bot: DeclaredBot, d: ScreenDeps = {}): Promise<BotScreen | null> {
  const now = await botNow(bot, d.ready)
  if (now.state !== 'stuck' || !now.stuck) return null
  const pane = await look(bot, d)
  const q = pane === null ? null : question(now.stuck, pane)
  if (!q) return null
  return { stuck: now.stuck, detail: now.detail, text: trimmed(pane!), id: q.id, ...(q.menu ? { rows: q.menu.rows } : { enter: true }) }
}

/** How long a key may take to show, in looks 100 ms apart. */
const LOOKS = 30

/** Press what the person chose: a row of the menu they saw, or Enter. */
export async function answerScreen(bot: DeclaredBot, id: unknown, choice: unknown, d: ScreenDeps & { hold: Hold }): Promise<void> {
  const done = await d.hold(async () => { await answerHeld(bot, id, choice, d); return true })
  if (done === null) throw new ScreenError('Its screen is being answered or typed into right now. Look again.')
}

async function answerHeld(bot: DeclaredBot, id: unknown, choice: unknown, d: ScreenDeps): Promise<void> {
  const changed = new ScreenError('Its screen has changed since. Look again.')
  const key = d.key ?? sendKey
  const sleep = d.sleep ?? realSleep
  const screen = await botScreen(bot, d)
  if (!screen || screen.id !== id) throw changed
  const want = choice === 'enter' ? -1 : typeof choice === 'string' ? screen.rows?.indexOf(choice) ?? -1 : -1
  if (choice === 'enter' ? !screen.enter : want < 0) throw new ScreenError('That is not one of its answers.')
  /** Where its cursor is, on the very question that was seen. */
  const at = async (): Promise<number> => {
    const pane = await look(bot, d)
    const q = pane === null ? null : question(screen.stuck, pane)
    if (!q || q.id !== id) throw changed
    return q.menu?.at ?? -1
  }
  let here = await at()
  while (here !== want) {
    const next = here + (here < want ? 1 : -1)
    await key(bot.session, here < want ? 'Down' : 'Up')
    let now = here
    for (let i = 0; i < LOOKS && now === here; i++) { await sleep(100); now = await at() }
    if (now !== next) throw new ScreenError('The cursor did not move to that answer. Answer it in its terminal.')
    here = now
  }
  // Seen to stay there, then Enter.
  await sleep(150)
  if ((await at()) !== want) throw new ScreenError('The cursor did not stay on that answer. Answer it in its terminal.')
  await key(bot.session, 'Enter')
  // Until it is gone, the next tap would be read off this same screen.
  for (let i = 0; i < LOOKS; i++) {
    await sleep(100)
    const gone = await at().then(() => false, e => { if (e === changed) return true; throw e })
    if (gone) return
  }
  throw new ScreenError('Enter was pressed, but the question is still on its screen. Look at its terminal.')
}
