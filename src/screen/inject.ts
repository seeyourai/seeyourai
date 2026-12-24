// Type one message into a bot's session, only when it is at its input box. For what cannot be
// pushed over a channel: the web channel and the schedules of a bot on typed delivery (a
// non-Anthropic endpoint, docs/OLLAMA.md, or channels off for the organization).
//
// `seeyourai internal inject <session>` reads the text on stdin. Exit 0 = submitted; 75
// (EX_TEMPFAIL) = nothing happened or it is unproven, try again with the same text; 79
// (EX_WAIT) = the same, and nothing is wrong: the bot is still on an earlier message.

import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { capturePane, paneInMode, pasteBlock, sendEnter, type Target } from '../lib/system/tmux.ts'
import { BOT_NAME_RE } from '../agents/view.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { execCapture, sleep, isDescendantOf, processParents } from '../lib/core/proc.ts'
import { providerStateDir } from './session-notes.ts'
import { ago, clockNow, giveUpTurn, hash, monoAgo, oneAtATime, openTurn, past, readOpenTurn, turnSeemsOver, type Clock } from './turn.ts'
import { extractPromptQuote, inputBox, type InputBox } from './prompt-detect.ts'
import { parseEnvelope, postNotice, UNMATCHED, UNSURE } from '../chat/index.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

export const EX_TEMPFAIL = 75
export const EX_WAIT = 79
export type InjectResult = { ok: true } | { ok: false; reason: string; wait?: true }

/** The part before the colon goes to the thread, the rest to the log only. */
const failed = (e: unknown) => `something went wrong while typing it: ${e instanceof Error ? e.message : String(e)}`
const no = (reason: string): InjectResult => ({ ok: false, reason })
const later: InjectResult = { ok: false, reason: 'it is still working on an earlier message', wait: true }

/** How long one injector waits for another. Under the web channel's 30s. */
const LOCK_WAIT_MS = 12_000

/**
 * One typist per session at a time: schedules, the web channel and /clear would
 * otherwise see the same empty box and paste into each other. null = still busy.
 */
export async function withInputLock<T>(stateDir: string, fn: () => Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T | null> {
  const end = performance.now() + waitMs
  for (;;) {
    const release = tryMachineLock(join(stateDir, 'inject.lock'))
    if (release) {
      try {
        return await fn()
      } finally {
        release()
      }
    }
    if (performance.now() >= end) return null
    await sleep(100)
  }
}

/**
 * What was last put in the input box and not seen to leave it, so that text a slow
 * or killed run left there is known to be ours. Reset at each launch.
 */
export interface Pending {
  text?: string
  /** When it was pasted, and that by the monotonic clock. */
  at?: number
  mono?: number
  /** It was seen in the box, so it will not show up there a second time. */
  seen?: boolean
  /** Enter was pressed while the box held exactly `text`. */
  entered?: boolean
  /** Leftovers submitted on behalf of another message, whose own retry must not paste again. */
  done?: string[]
}
const pendingFile = (stateDir: string) => join(stateDir, 'inject.json')

function readPending(dir: string): Pending {
  try {
    const p = JSON.parse(readFileSync(pendingFile(dir), 'utf8'))
    return p && typeof p === 'object' ? { ...p, done: Array.isArray(p.done) ? p.done : [] } : {}
  } catch {
    return {}
  }
}
function writePending(dir: string, p: Pending): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(pendingFile(dir), JSON.stringify(p), { mode: 0o600 })
}

/** A paste that has not shown up for this long is lost. Until then nothing more is pasted: it could still come. */
const LATE_MS = () => Number(process.env.BOT_PASTE_LATE_MS) || 5 * 60_000
const mayStillCome = (p: Pending) => !!p.text && !p.seen && (ago({ wall: p.at, mono: p.mono }, clockNow()) ?? Infinity) < LATE_MS()

/**
 * The time of the paste on the wall clock as it is now, for lines in a transcript: one set back
 * since must not make a line of the paste's look older than it. 0: any line counts.
 */
export function pastedSince(p: Pending, c: Clock = clockNow()): number {
  const at = p.at ?? 0
  if (typeof p.mono === 'number' && p.mono <= c.mono) return Math.min(at, c.wall - monoAgo({ wall: p.at, mono: p.mono }, c))
  return past(at, c.wall)
}

/** Is there a paste that could still land in the box, which looks empty? */
export const pasteMayStillCome = (dir: string): boolean => mayStillCome(readPending(dir))

/** As far as a screen can be trusted to show it: no wrapping, spaces or non-ASCII (tmux may draw that as `_`). */
const visible = (s: string) => s.replace(/[^\x21-\x7e]|_/g, '')

type Drawn = Pick<InputBox, 'state' | 'text'> & Partial<InputBox>

/** What a screen may leave out or draw in parts: emoji, and the marks that only change the letter before them. */
const PICTURE = /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\p{M}\p{Cf}]/u
const oneLine = (s: string): string[] => Array.from(s.normalize('NFC').replace(/\s+/g, ' ').trim())
/** A box that shows only the end of a text must show this much of it. */
const SURE = 40

/** Does the box hold exactly `text`, and nothing anyone else typed? A tall one shows only its end. */
export function boxHolds(box: Drawn, text: string): boolean {
  if (box.state !== 'draft' || box.below) return false
  const marker = /^\[Pasted text #\d+(?: \+(\d+) lines)?\]$/.exec(box.text.trim())
  if (marker) return Number(marker[1] ?? 0) === (text.match(/\n/g) ?? []).length
  // From the end, as that is always in view. A row may end at a space, or in the middle of a word, so a space
  // that someone typed exactly there cannot be told from the end of the row.
  const all = oneLine(text)
  let at = all.length
  let same = 0
  for (const row of box.text.split('\n').map(oneLine).reverse()) {
    if (!row.length) continue
    if (all[at - 1] === ' ') at--
    let spare = 0
    for (let i = row.length - 1; i >= 0;) {
      const [shown, ours] = [row[i]!, all[at - 1]]
      if (shown === ours) { i--; at--; same++; spare = 0 }
      // tmux may draw a character it does not know as `_`, twice for a wide one.
      else if (shown === '_' && ours && ours > '\x7f') { i--; at--; spare++ }
      else if (shown === '_' && spare) { i--; spare-- }
      else if (ours && PICTURE.test(ours)) at--
      else return false
    }
  }
  while (at && PICTURE.test(all[at - 1]!)) at--
  return same > 0 && (at === 0 || (!!box.scrolled && same >= SURE))
}

/** Is `text` in there, whatever else is? Also as something Claude Code made of it. */
function boxShows(box: InputBox, text: string): boolean {
  return box.state === 'draft' && (boxHolds(box, text) || visible(box.text).includes(visible(text)) || /\[(Pasted text|Image) #\d/.test(box.text))
}

/** Did Claude Code take `text` as a prompt? Then one of its transcripts has it. */
export function inTranscript(configDir: string, text: string, since: number): boolean {
  // Some prompts are the same each time: an earlier one's line doesn't count, nor one
  // without a time, which only repeats it (`last-prompt`). A prompt's always has one.
  const written = (line: string) => {
    try {
      return Date.parse(JSON.parse(line).timestamp) >= since - 1000
    } catch {
      return false // still being written
    }
  }
  const first = JSON.stringify(text.split('\n')[0]!.slice(0, 200)).slice(1, -1)
  const ls = (d: string) => {
    try {
      return readdirSync(d)
    } catch {
      return []
    }
  }
  const projects = join(configDir, 'projects')
  return ls(projects).some(p => ls(join(projects, p)).some(f => {
    try {
      const file = join(projects, p, f)
      return f.endsWith('.jsonl') && statSync(file).mtimeMs >= since - 1000 &&
        readFileSync(file, 'utf8').split('\n').some(l => l.includes(first) && written(l))
    } catch {
      return false
    }
  }))
}

/** Is the running session on a turn, so that nothing more may be typed? `pane` is its screen now. */
export async function turnRunning(dir: string, pane: string): Promise<boolean> {
  const t = oneAtATime(dir) ? readOpenTurn(dir) : null
  if (!t) return false
  if (!turnSeemsOver(dir, t, pane)) return true
  await dropTurn(dir)
  return false
}

/** Ends a turn that will not end by itself, and says so in the threads it was for. Throws, and ends nothing, if it can't. */
export async function dropTurn(dir: string): Promise<void> {
  const t = readOpenTurn(dir)
  if (!t) return
  await postNotice({ ...botOf(dir), messages: t.web, text: UNMATCHED, since: new Date(t.since).toISOString() })
  giveUpTurn(dir, t)
}

interface InputGuard {
  inputBox: (screen: string) => InputBox
  canType: () => Promise<boolean>
}

/** `stateDir` is the bot's providerStateDir; `configDir` its CLAUDE_CONFIG_DIR. */
export async function injectText(target: Target, text: string, stateDir: string, configDir = join(stateDir, 'claude'), guard?: InputGuard): Promise<InjectResult> {
  try {
    return (await withInputLock(stateDir, () => injectLocked(target, text, stateDir, configDir, guard))) ?? no('another message is being typed')
  } catch (e) {
    return no(failed(e))
  }
}

async function injectLocked(target: Target, text: string, dir: string, configDir: string, guard?: InputGuard): Promise<InjectResult> {
  const mode = await paneInMode(target)
  if (mode === null) return no('the tmux session is not running')
  if (mode !== '0') return no('the pane is in copy mode (someone is scrolling it)')

  const look = async () => {
    const pane = await capturePane(target, { escapes: true })
    return { pane: pane ?? '', box: pane === null ? ({ state: 'absent' } as InputBox) : (guard?.inputBox ?? inputBox)(pane) }
  }
  let pending = readPending(dir)
  const done = pending.done ?? []
  /** Null: nothing of ours is in the box, or on its way there. */
  const note = (p: Pending | null) => writePending(dir, (pending = { ...p, done }))
  const drop = (h: string) => done.splice(0, done.length, ...done.filter(d => d !== h))
  if (done.includes(hash(text))) {
    drop(hash(text))
    note(pending)
    return { ok: true }
  }

  // Presses Enter on `body`, which must be what the box holds. A dialog can open at
  // any moment and would take Enter as "yes", so look right before every one.
  const submit = async (body: string): Promise<InjectResult> => {
    for (let i = 0; i < 3; i++) { // The session can swallow an Enter while it still handles the paste.
      const canType = guard ? await guard.canType() : true
      const { box } = await look()
      if (i > 0 && box.state === 'ready') return { ok: true }
      // After our Enter, a guarded session that went busy (or shows its working line
      // instead of a box) took the line: its turn runs, and nothing of ours is left.
      if (i > 0 && guard && (!canType || box.state === 'absent')) { note(null); return { ok: true } }
      if (!canType) return later
      if (box.state === 'absent') return no('a dialog is open, so Enter was not pressed')
      if (!boxHolds(box, body)) return no('the input box holds something else as well; not submitted')
      note({ ...pending, text: body, seen: true, entered: true })
      if (oneAtATime(dir)) openTurn(dir, { key: hash(body), web: webMessage(body) })
      if (!(await sendEnter(target))) return no('tmux refused the Enter')
      if (await settles(async () => (await look()).box.state === 'ready')) return { ok: true }
    }
    return no('pasted into the input box, but Enter did not submit it')
  }

  /** What was in the box has left it, and nobody saw how. Returns whether it counts as submitted. */
  const gone = async (p: Pending): Promise<boolean> => {
    const { text: left = '', entered } = p
    const taken = await settles(async () => inTranscript(configDir, left, pastedSince(p)), 5)
    const e = webMessage(left)
    // Not taken after our Enter: someone emptied the box, or the transcript is late, so
    // an answer is still posted. Taken without our Enter: someone sent it, perhaps with
    // words of their own, and then nothing is posted for it.
    if (e && (entered ? !taken : taken && oneAtATime(dir))) await postNotice({ ...botOf(dir), messages: [e], text: UNSURE, mark: entered ? 'unsure' : 'unmatched' })
    if (taken || entered) done.push(hash(left))
    done.splice(0, done.length - 50)
    note(null)
    return taken || !!entered
  }

  let before = await look()
  if (before.box.state === 'ready' && pending.text && !pending.seen) {
    // Pasted, and not seen yet. It can still come, on a machine that is short of
    // memory, and a second copy would leave a box that nobody here may touch.
    const left = pending.text
    await settles(async () => (before = await look()).box.state !== 'ready', mayStillCome(pending) ? 5 : 30)
    if (before.box.state === 'ready') {
      if (mayStillCome(pending)) return no('an earlier message was pasted and has not shown up in the input box yet')
      if ((await gone(pending)) && left === text) {
        drop(hash(text))
        note(null)
        return { ok: true }
      }
    }
  }
  if (before.box.state === 'absent') {
    const shown = extractPromptQuote(before.pane.replace(/\x1b\[[0-9;:]*m/g, ''), 6, 300)
    return no(`the session is not at its input box (a dialog is open, or it is still starting): ${shown.replace(/\s+/g, ' ')}`)
  }
  if (before.box.state === 'draft') {
    const left = pending.text
    if (left && !pending.seen && boxShows(before.box, left)) note({ ...pending, seen: true })
    if (!left || !boxHolds(before.box, left)) return no('there is unsent text in the input box (send or clear it in its terminal, or restart the agent)')
    // Its own turn is not what it waits for: Enter never went through.
    if (readOpenTurn(dir)?.key !== hash(left) && (await turnRunning(dir, before.pane))) return later
    const r = await submit(left)
    if (!r.ok) return r
    if (left !== text) done.push(hash(left))
    note(null)
    if (left === text) return r
  } else if (pending.text) {
    const left = pending.text
    if ((await gone(pending)) && left === text) {
      drop(hash(text))
      note(null)
      return { ok: true }
    }
  }

  if (await turnRunning(dir, (await look()).pane)) return later
  if (guard && !(await guard.canType())) return later
  // That took a while, if it posted a notice.
  if ((await look()).box.state !== 'ready') return no('something else was typed, or a dialog opened, right before the paste')
  const c = clockNow()
  note({ text, at: c.wall, mono: c.mono })
  if (!(await pasteBlock(target, text))) {
    note(null)
    return no('tmux refused the paste')
  }
  if (!(await settles(async () => boxHolds((await look()).box, text)))) {
    if (boxShows((await look()).box, text)) note({ ...pending, seen: true })
    return no('pasted, but the input box did not take it; not submitted')
  }
  note({ ...pending, seen: true })
  const r = await submit(text)
  if (r.ok) note(null)
  return r
}

const botOf = (dir: string) => ({ home: dirname(dirname(dir)), bot: basename(dir) })

function webMessage(text: string) {
  const e = parseEnvelope(text)
  return e && !e.kind ? e : null
}

/** How far apart the looks are while the screen settles; each wait is a number of looks. Set
 *  by BOT_INJECT_LOOK_MS for a stand-in session that redraws at once (the tests). */
const LOOK_MS = () => Number(process.env.BOT_INJECT_LOOK_MS) || 100

async function settles(check: () => Promise<boolean>, tries = 20): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await check()) return true
    await sleep(LOOK_MS())
  }
  return false
}

/** The pane the calling process runs in. Aiming at the session would hit whatever pane is
 *  selected, and a dead session's channel server would type into its successor. */
export async function ownPane(session: string, pid: number): Promise<{ pane: string } | null> {
  const r = await execCapture(['tmux', 'list-panes', '-s', '-t', `=${session}:`, '-F', '#{pane_id} #{pane_pid}'])
  if (r.code !== 0) return null
  const parents = await processParents()
  for (const line of r.stdout.split('\n')) {
    const [id, panePid] = line.trim().split(' ')
    if (id && isDescendantOf(pid, new Set([Number(panePid)]), parents)) return { pane: id }
  }
  return null
}

/** Any answer at all counts; only a server that is not there would lose the message to an API error. */
async function endpointUp(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'manual' })
    return true
  } catch {
    return false
  }
}

export async function cmdInject(session: string | undefined): Promise<number> {
  const fail = (reason: string) => {
    process.stderr.write(`${reason}\n`)
    return EX_TEMPFAIL
  }
  const { SEEYOURAI_HOME: home, BOT_NAME: bot, BOT_PROVIDER: provider, ANTHROPIC_BASE_URL: url } = process.env
  if (!session) return fail('usage: seeyourai internal inject <session> < text')
  if (!home || !isAbsolute(home) || !bot || !BOT_NAME_RE.test(bot)) return fail('SEEYOURAI_HOME or BOT_NAME is not set')
  const text = await new Response(Bun.stdin.stream()).text()
  if (!text.trim()) return fail('nothing to inject')
  const pane = await ownPane(session, process.pid).catch(e => fail(failed(e)))
  if (typeof pane === 'number') return pane
  if (!pane) return fail(`not running inside tmux session '${session}'`)
  if (provider && url && !(await endpointUp(url))) return fail('its model server (Ollama) does not answer')
  const r = await injectText(pane, text, providerStateDir(home, bot), process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))
  return r.ok ? 0 : r.wait ? (fail(r.reason), EX_WAIT) : fail(r.reason)
}
