// Claude Code's "Accessing workspace … Trust this folder?" startup dialog: recognise it in a
// captured pane, and answer it SAFELY.
//
// The default row differs by version: 2.1.332 pre-selects "No, exit", so a bare Enter exits the
// agent. So the cursor is moved to the Yes row one key at a time, the pane is re-read, and only
// then is Enter pressed. If that can't be confirmed, nothing is pressed.
//
// Only for a dialog that names exactly the folder the bot was launched in.

const CURSOR = '❯'
const YES_RE = /Yes, (?:I trust|proceed)/
const NO_RE = /No, (?:exit|continue)/
const MARKERS = [/Accessing workspace/, /Quick safety check/, /project you created or one you trust/, /Enter to confirm/, NO_RE]

export interface TrustDialog {
  /** Which row the cursor is on; null when the pane doesn't say unambiguously. */
  cursor: 'yes' | 'no' | null
  /** The key that moves the cursor from the No row to the Yes row; null if the rows can't both be seen. */
  moveToYes: 'Up' | 'Down' | null
}

/**
 * The dialog's option rows, or null. Text printed over the dialog can damage a row
 * (`e❯oYes, I trust this folderot may be stuck…`), so a row is found by its label and the
 * cursor by a ❯ anywhere to its left.
 */
export function parseTrustDialog(pane: string): TrustDialog | null {
  const lines = pane.split('\n')
  let yes = -1
  for (let i = lines.length - 1; i >= 0 && yes < 0; i--) if (YES_RE.test(lines[i]!)) yes = i
  if (yes < 0 || !MARKERS.some(m => m.test(pane))) return null

  // The No row sits right next to the Yes row (either side).
  let no = -1
  for (const i of [yes - 1, yes + 1, yes - 2, yes + 2]) {
    if (no < 0 && i >= 0 && i < lines.length && NO_RE.test(lines[i]!)) no = i
  }
  const marked = (i: number, re: RegExp): boolean => {
    if (i < 0) return false
    const at = lines[i]!.indexOf(CURSOR)
    return at >= 0 && at < lines[i]!.search(re)
  }
  const onYes = marked(yes, YES_RE)
  const onNo = marked(no, NO_RE)
  return {
    cursor: onYes === onNo ? null : onYes ? 'yes' : 'no',
    moveToYes: no < 0 ? null : no < yes ? 'Down' : 'Up',
  }
}

/** Any sign of the dialog, even too damaged to parse. Used for "is it really gone?" and for warnings. */
export function trustDialogHint(pane: string): boolean {
  if (parseTrustDialog(pane)) return true
  return /Quick safety check|Accessing workspace:/.test(pane) && /Enter to confirm|No, exit/.test(pane)
}

/** Does the dialog name exactly this folder? A long path wraps, so lines are joined, and it must
 *  end where `dir` ends: `/x/bot` never matches `/x/bot-2` wrapped at the hyphen. */
export function trustDialogNames(pane: string, dir: string): boolean {
  const want = dir.replace(/\s+/g, '')
  if (!want) return false
  const lines = pane.split('\n').map(l => l.trim())
  let h = -1
  for (let i = lines.length - 1; i >= 0 && h < 0; i--) if (lines[i]!.endsWith('Accessing workspace:')) h = i
  if (h < 0) return false
  let got = ''
  for (const line of lines.slice(h + 1)) {
    if (!got && !line) continue
    if (!line || line.startsWith('Quick safety check')) break
    got += line.replace(/\s+/g, '')
    if (got.length > want.length) return false
  }
  return got === want
}

export interface TrustPane {
  /** The visible pane, or with `history` the recent scrollback too. null = pane gone. */
  capture: (history?: boolean) => Promise<string | null>
  sendKey: (key: 'Up' | 'Down' | 'Enter') => Promise<void>
  /** Is the agent that owns the dialog still running? */
  alive: () => boolean | Promise<boolean>
  pause: (ms: number) => Promise<void>
}

export type TrustStep = 'none' | 'open' | 'accepted'

const MAX_MOVES = 10
const MAX_ENTERS = 3
/** Polls to wait for an Enter to take effect before considering another. */
const ENTER_WAIT_POLLS = 4
/** Polls in a row the dialog must be absent before it counts as gone. */
const GONE_POLLS = 2

/** One launch's worth of answering. Call step() once per poll, then warning() at the end. */
export class TrustAccepter {
  private moves = 0
  private enters = 0
  private sinceEnter = 0
  private gone = 0
  private seen = false
  private done = false
  private problem = ''

  constructor(
    private readonly pane: TrustPane,
    /** The launch directory, realpath'd: the only folder this will trust. */
    private readonly dir: string,
  ) {}

  async step(current: string): Promise<TrustStep> {
    if (this.done) return 'none'
    const dialog = parseTrustDialog(current)
    if (!dialog) {
      if (trustDialogHint(current)) {
        this.seen = true
        this.gone = 0
        this.problem = 'the dialog is on screen but its option rows are not readable'
        return 'open'
      }
      if (!this.enters) return 'none'
      // Enter was pressed on a confirmed Yes. Accepted = the dialog is really
      // gone AND the agent survived it (a dead agent also removes the dialog).
      if (!current.trim() || !(await this.pane.alive())) return 'open'
      if (++this.gone < GONE_POLLS) return 'open'
      this.done = true
      return 'accepted'
    }

    this.seen = true
    this.gone = 0
    if (!(await this.namesOurFolder(current))) {
      this.problem = `the dialog does not name this agent's own folder (${this.dir})`
      return 'open'
    }
    if (dialog.cursor === 'yes') {
      if (this.enters > 0 && ++this.sinceEnter < ENTER_WAIT_POLLS) return 'open'
      if (this.enters >= MAX_ENTERS) {
        this.problem = `still on screen after ${this.enters} Enter presses on the Yes row`
        return 'open'
      }
      await this.enterIfStillOnYes()
      return 'open'
    }
    if (dialog.cursor === null || !dialog.moveToYes) {
      this.problem = 'cannot tell which row the cursor is on'
      return 'open'
    }
    if (this.moves >= MAX_MOVES) {
      this.problem = `the cursor did not reach the Yes row after ${this.moves} key presses`
      return 'open'
    }
    this.moves++
    this.problem = 'moved the cursor but could not confirm it is on the Yes row'
    await this.pane.sendKey(dialog.moveToYes)
    await this.pane.pause(150)
    await this.enterIfStillOnYes()
    return 'open'
  }

  /** Re-read the pane, and press Enter only if the cursor is on Yes right now. */
  private async enterIfStillOnYes(): Promise<void> {
    const now = await this.pane.capture()
    if (now === null || parseTrustDialog(now)?.cursor !== 'yes') return
    if (!(await this.namesOurFolder(now)) || !(await this.pane.alive())) return
    this.enters++
    this.sinceEnter = 0
    this.problem = 'pressed Enter on the Yes row but the dialog did not close'
    await this.pane.sendKey('Enter')
  }

  private async namesOurFolder(current: string): Promise<boolean> {
    if (/Accessing workspace:/.test(current)) return trustDialogNames(current, this.dir)
    // A tall dialog in a short pane scrolls its own header off the top.
    const history = await this.pane.capture(true)
    return history !== null && trustDialogNames(history, this.dir)
  }

  /** What to log if the dialog was seen and never confirmed as accepted; null otherwise. */
  warning(): string | null {
    if (!this.seen || this.done) return null
    return this.problem || 'the dialog was not answered'
  }
}
