// What Claude Code asks a bot's owner before it starts (theme, the bypass-permissions
// warning, …), shown in its own words, and answered by the person's own tap: the same
// keys they would press in its terminal. Nothing is answered for them, no file is
// edited, and a key is pressed only while the screen is the one they saw.

import { clearTrustGrant, harnessNamed, hasTrustGrant } from '../harness/index.ts'
import type { HarnessKind } from '../lib/core/harness-kinds.ts'
import { harnessOf } from '../harness/which.ts'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { asksForTool, firstRunScreen, type StuckKind } from './readiness.ts'
import { parseMenu, type Menu } from '../lib/bot/menu.ts'
import { sleep as realSleep } from '../lib/core/proc.ts'
import { capturePane, sendKey } from '../lib/system/tmux.ts'
import { declaredBot, type DeclaredBot } from '../agents/index.ts'
import { holdInput } from '../screen/index.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { botNow, type BotNow, type ReadyDeps } from './ready.ts'

export interface ScreenDeps {
  ready?: ReadyDeps
  capture?: (session: string) => Promise<string | null>
  key?: (session: string, key: 'Up' | 'Down' | 'Enter') => Promise<void>
  sleep?: (ms: number) => Promise<void>
  /** The agent's state under the seeyourai home, where the owner's trust grant is. None = nothing is granted. */
  grantDir?: string
  now?: () => number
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
  /** Set on Grok's and Codex's own trust screen: the one answer that is pressed, with a grant, is `rows[yes]`. */
  tool?: ToolWithTrust
  yes?: number
}

/** The tools whose own trust screen is answered, and only with the owner's saved grant (harness/trust-grant.ts). */
/** A program whose trust question seeyourai answers on its screen from the owner's grant (harness/adapter.ts trust). */
export type ToolWithTrust = HarnessKind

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

interface Question { id: string; menu: Menu | null; enter: boolean; yes?: number }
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

/**
 * Grok's trust screen, strictly: its question, then the folder it names (this agent's own), then a numbered menu
 * with the cursor mark directly below, at the bottom of the screen. Rows come from that block only, so agent
 * output quoting the question above some other dialog is never taken for it.
 */
function toolTrustQuestion(tool: ToolWithTrust, pane: string, dir: string): Question | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''))
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  let ask = -1
  for (let i = lines.length - 1; i >= 0; i--) if (harnessNamed(tool).screen?.(lines[i])?.kind === 'trust') { ask = i; break }
  if (ask < 0) return null
  let i = ask + 1
  while (i < lines.length && !lines[i]!.trim()) i++
  const named = lines[i]?.trim()
  const mine = new Set([dir, (() => { try { return realpathSync(dir) } catch { return dir } })()])
  if (!named || !mine.has(named)) return null
  i++
  while (i < lines.length && !lines[i]!.trim()) i++
  const rows: string[] = []
  let at = -1
  for (; i < lines.length; i++) {
    const m = /^\s*(❯)?\s*(\d+)\.\s+(\S.*)$/.exec(lines[i]!)
    if (!m || Number(m[2]) !== rows.length + 1) break
    if (m[1]) { if (at >= 0) return null; at = rows.length }
    rows.push(`${m[2]}. ${m[3]}`)
  }
  // Below the menu only blank lines and a key hint: the menu is the bottom of the screen.
  for (; i < lines.length; i++) if (lines[i]!.trim() && !/^\s*(Enter|Esc|Use |↑|Press )/i.test(lines[i]!)) return null
  const yes = rows.flatMap((r, k) => (/^\d+\.\s+Yes\b/i.test(r) ? [k] : []))
  if (rows.length < 2 || rows.length > 6 || at < 0 || yes.length !== 1) return null
  const what = `${tool}-trust\n${dir}\n${rows.join('\n')}`
  return { id: createHash('sha256').update(what).digest('hex').slice(0, 16), menu: { rows, at }, enter: false, yes: yes[0]! }
}

const granted = (bot: DeclaredBot, tool: ToolWithTrust, d: ScreenDeps): boolean => !!d.grantDir && hasTrustGrant(d.grantDir, bot.dir, tool, (d.now ?? Date.now)())

const toolOf = (bot: DeclaredBot): ToolWithTrust | null => {
  const program = harnessOf(bot.raw).harness
  return program.trust?.how === 'screen' ? program.kind : null
}

/** What it is stuck on, when that is a question that can be answered; else null. */
export async function botScreen(bot: DeclaredBot, d: ScreenDeps = {}): Promise<BotScreen | null> {
  const now = await botNow(bot, d.ready)
  if (now.state !== 'stuck' || !now.stuck) return null
  const pane = await look(bot, d)
  const tool = toolOf(bot)
  // Grok and Codex ask in their own words; theirs is answered only with the owner's grant for this folder.
  if (tool) {
    const t = pane === null || now.stuck !== 'trust' || !granted(bot, tool, d) ? null : toolTrustQuestion(tool, pane, bot.dir)
    return t ? { stuck: now.stuck, detail: now.detail, text: trimmed(pane!), id: t.id, rows: t.menu!.rows, tool, yes: t.yes! } : null
  }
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
  // A trust screen with a grant takes yes and nothing else.
  if (screen.tool && want !== screen.yes) throw new ScreenError('Only yes is answered here.')
  /** Where its cursor is, on the very question that was seen. */
  const at = async (): Promise<number> => {
    const pane = await look(bot, d)
    const q = pane === null ? null : screen.tool ? (granted(bot, screen.tool, d) ? toolTrustQuestion(screen.tool, pane, bot.dir) : null) : question(screen.stuck, pane)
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
  // A grant answers once.
  if (screen.tool && d.grantDir) clearTrustGrant(d.grantDir)
  await key(bot.session, 'Enter')
  // Until it is gone, the next tap would be read off this same screen.
  for (let i = 0; i < LOOKS; i++) {
    await sleep(100)
    const gone = await at().then(() => false, e => { if (e === changed) return true; throw e })
    if (gone) return
  }
  throw new ScreenError('Enter was pressed, but the question is still on its screen. Look at its terminal.')
}

/**
 * For the watchdog, on the tool's own trust screen: answer yes when the owner has saved a grant for this tool and
 * folder, and only then. True = it was answered. Never throws: a screen it cannot answer stays for a person.
 */
export async function answerGrantedTrust(seeyouraiHome: string, botName: string, d: ScreenDeps & { hold?: Hold } = {}): Promise<boolean> {
  try {
    const bot = await declaredBot(seeyouraiHome, botName)
    if (!bot) return false
    const dd = { ...d, grantDir: providerStateDir(seeyouraiHome, botName) }
    const screen = await botScreen(bot, dd)
    if (!screen?.tool || screen.yes === undefined) return false
    await answerScreen(bot, screen.id, screen.rows![screen.yes], { ...dd, hold: d.hold ?? (fn => holdInput(seeyouraiHome, botName, fn, 2000)) })
    return true
  } catch {
    return false
  }
}
