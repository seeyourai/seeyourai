// The agent canvas: a pane beside the conversation whose content the BOT sets, changes and can
// read back, and whose taps go back to it. This file is the rules, with no I/O: what the state
// is, how a `show` or a `clear` changes it, what a tap is and how it reaches the bot.
//
// WHO WRITES WHAT. One canvas per bot, two small JSON files in the bot's web-channel folder
// (`channels/<bot>/web/`, where the threads and attachments are), each written by ONE process
// so no write races another:
//   canvas.json        the bot's channel server (channels/web/canvas.ts), when the bot calls `canvas`.
//   canvas-taps.json   the dashboard's daemon (commands/canvas.ts), when the person taps.
// The daemon watches canvas.json and sends the page the new state on the chat socket it
// already has (commands/chat-ws.ts). A tap is POSTed, stored, and also appended to the thread
// as an ordinary message from the person, in the one fixed format of formatTap().
//
// WHAT "SHOW" MEANS FOR A2UI. A call that holds a createSurface starts the canvas over with
// that batch. A call without one is an UPDATE of what is showing (updateComponents,
// updateDataModel): its messages are added to the stored list, which the page replays. So the
// stored list is the state, and it is bounded (canvas-a2ui.ts MAX_A2UI_BYTES): when a bot
// outgrows it, it is told to start over.

import { checkViewPath } from './canvas-view.ts'
import { validateA2ui, type A2uiMessage } from './canvas-a2ui.ts'
import { isCanvasView, type CanvasNavigation } from './canvas-navigation.ts'

export const CANVAS_FILE = 'canvas.json'
export const CANVAS_TAPS_FILE = 'canvas-taps.json'
export const MAX_TAPS = 20
/** A repeated A2UI tap within this long is dropped (a double tap, a bounce). */
export const TAP_REPEAT_MS = 500
export const MAX_TITLE = 80
/** The title of a live browser view shown without one, so an old canvas's title never labels it. */
export const BROWSER_DEFAULT_TITLE = 'Live browser'
export const MAX_BROWSER_CONTROLS = 6
export const BROWSER_CONTROL_VARIANTS = ['primary', 'outline', 'secondary'] as const
export const BROWSER_CONTROL_SURFACE = 'browser-controls'
export const BROWSER_CONTROL_EVENT = 'browser_control'
export const BROWSER_CONTROL_ID_PATTERN = '^[A-Za-z0-9_-]{1,64}$'
export const MAX_BROWSER_CONTROL_LABEL = 64
const CONTROL_ID = new RegExp(BROWSER_CONTROL_ID_PATTERN)
const SHORT = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,64}$/
const MAX_CONTEXT_CHARS = 400
const MAX_CONTEXT_BYTES = 2048

export interface BrowserControl {
  id: string
  label: string
  variant?: typeof BROWSER_CONTROL_VARIANTS[number]
}

export interface CanvasState {
  v: 1
  /** Which bot set it. */
  bot: string
  /** Goes up on every write: the page's "something changed". */
  rev: number
  /** Goes up when the content is REPLACED (a new view, a fresh createSurface, a clear), not on an update. */
  epoch: number
  kind: 'none' | 'view' | 'a2ui' | 'browser'
  title?: string
  /** `view`: the path of this dashboard to show (canvas-view.ts). */
  path?: string
  /** `a2ui`: the stored messages, checked (canvas-a2ui.ts). */
  messages?: A2uiMessage[]
  /** `browser`: standing buttons docked above the live view. */
  controls?: BrowserControl[]
  /** The latest main-view request, independently numbered from canvas content. */
  navigation?: CanvasNavigation
  /** When it was last changed, ISO. */
  ts: string
}

export const emptyCanvas = (bot: string, now = new Date(0)): CanvasState => ({ v: 1, bot, rev: 0, epoch: 0, kind: 'none', ts: now.toISOString() })

/** A canvas read off disk: what is there if it makes sense, else an empty one. */
export function parseCanvas(raw: unknown, bot: string): CanvasState {
  const r = raw as Partial<CanvasState> | null
  if (!r || typeof r !== 'object' || r.v !== 1 || typeof r.rev !== 'number' || typeof r.epoch !== 'number' || typeof r.ts !== 'string') return emptyCanvas(bot)
  const nav = r.navigation
  const navigation = nav && isCanvasView(nav.view) && Number.isSafeInteger(nav.rev) && nav.rev > 0
    ? { view: nav.view, rev: nav.rev } : undefined
  const base = { v: 1 as const, bot: typeof r.bot === 'string' ? r.bot : bot, rev: r.rev, epoch: r.epoch, ts: r.ts, ...(navigation && { navigation }) }
  const title = typeof r.title === 'string' && r.title ? { title: r.title.slice(0, MAX_TITLE) } : {}
  if (r.kind === 'view' && typeof r.path === 'string') {
    const v = checkViewPath(r.path)
    if (v.ok) return { ...base, kind: 'view', path: v.path, ...title }
  }
  if (r.kind === 'browser') {
    const checked = checkControls(r.controls)
    return { ...base, kind: 'browser', ...title, ...(checked.ok && checked.controls.length ? { controls: checked.controls } : {}) }
  }
  if (r.kind === 'a2ui' && Array.isArray(r.messages) && validateA2ui(r.messages).ok) {
    return { ...base, kind: 'a2ui', messages: r.messages as A2uiMessage[], ...title }
  }
  return { ...base, kind: 'none' }
}

export type Change = { ok: true; state: CanvasState; note: string } | { ok: false; error: string }

export interface ShowInput {
  title?: unknown
  view?: unknown
  a2ui?: unknown
  controls?: unknown
}

function checkControls(input: unknown): { ok: true; controls: BrowserControl[] } | { ok: false; error: string } {
  if (input === undefined) return { ok: true, controls: [] }
  if (!Array.isArray(input) || input.length > MAX_BROWSER_CONTROLS) {
    return { ok: false, error: `controls must be a list of up to ${MAX_BROWSER_CONTROLS} buttons` }
  }
  const controls: BrowserControl[] = []
  const ids = new Set<string>()
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, error: 'each control must be an object' }
    const { id, label, variant } = item as Record<string, unknown>
    if (typeof id !== 'string' || !CONTROL_ID.test(id)) return { ok: false, error: 'control id must be 1–64 letters, digits, underscores or hyphens' }
    if (ids.has(id)) return { ok: false, error: `duplicate control id "${id}"` }
    if (typeof label !== 'string' || !SHORT.test(label) || !label.trim()) return { ok: false, error: `control "${id}" needs a single-line label of up to ${MAX_BROWSER_CONTROL_LABEL} characters` }
    const checkedVariant = BROWSER_CONTROL_VARIANTS.find(v => v === variant)
    if (variant !== undefined && !checkedVariant) return { ok: false, error: `control variant must be one of: ${BROWSER_CONTROL_VARIANTS.join(', ')}` }
    ids.add(id)
    controls.push({ id, label: label.trim(), ...(checkedVariant && { variant: checkedVariant }) })
  }
  return { ok: true, controls }
}

function cleanTitle(t: unknown): { ok: true; title: string | undefined } | { ok: false; error: string } {
  if (t === undefined || t === null || t === '') return { ok: true, title: undefined }
  if (typeof t !== 'string') return { ok: false, error: 'title must be a short string' }
  const s = t.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
  if (s.length > MAX_TITLE) return { ok: false, error: `title is ${s.length} characters; the most is ${MAX_TITLE}. It is a heading, not a caption` }
  return { ok: true, title: s || undefined }
}

/** `show`: what the canvas becomes, or why it cannot. Pure: `prev` and the time are given. */
export function applyShow(prev: CanvasState, input: ShowInput, now: Date): Change {
  const hasView = input.view !== undefined && input.view !== null
  const hasA2ui = input.a2ui !== undefined && input.a2ui !== null
  if (hasView === hasA2ui) return { ok: false, error: 'show needs exactly one of `view` (a path of this dashboard) or `a2ui` (a list of A2UI messages)' }
  if (input.controls !== undefined && input.view !== 'browser') return { ok: false, error: 'controls require view "browser"' }
  const t = cleanTitle(input.title)
  if (!t.ok) return t
  const base = { v: 1 as const, bot: prev.bot, rev: prev.rev + 1, ts: now.toISOString(), ...(prev.navigation && { navigation: prev.navigation }) }
  if (hasView) {
    if (input.view === 'browser') {
      const controls = input.controls === undefined && prev.kind === 'browser' ? prev.controls : input.controls
      const checked = checkControls(controls)
      if (!checked.ok) return checked
      return {
        ok: true,
        state: {
          ...base,
          epoch: prev.epoch + 1,
          kind: 'browser',
          // Never the previous canvas's title: a new view gets its own, or this default.
          title: t.title ?? BROWSER_DEFAULT_TITLE,
          ...(checked.controls.length ? { controls: checked.controls } : {}),
        },
        note: 'showing the live browser view',
      }
    }
    const v = checkViewPath(input.view)
    if (!v.ok) return v
    return {
      ok: true,
      state: { ...base, epoch: prev.epoch + 1, kind: 'view', path: v.path, ...(t.title ? { title: t.title } : {}) },
      note: `showing the dashboard page ${v.path}`,
    }
  }
  const batch = input.a2ui
  const starts = Array.isArray(batch) && batch.some(m => m && typeof m === 'object' && 'createSurface' in (m as object))
  if (!starts && prev.kind !== 'a2ui') {
    return { ok: false, error: 'nothing from a2ui is showing, so there is nothing to update. Start with a createSurface message (then updateComponents, with a component whose id is "root")' }
  }
  const all = starts ? batch : [...(prev.messages ?? []), ...(Array.isArray(batch) ? batch : [])]
  const checked = validateA2ui(all)
  if (!checked.ok) return checked
  const surfaces = Object.keys(checked.surfaces)
  return {
    ok: true,
    state: {
      ...base,
      epoch: starts ? prev.epoch + 1 : prev.epoch,
      kind: 'a2ui',
      messages: checked.messages,
      ...(t.title ? { title: t.title } : !starts && prev.title ? { title: prev.title } : {}),
    },
    note: `${starts ? 'showing' : 'updated'} A2UI surface${surfaces.length === 1 ? '' : 's'} ${surfaces.join(', ')}`,
  }
}

/** `clear`: nothing showing; the pane hides. */
export function applyClear(prev: CanvasState, now: Date): CanvasState {
  return { ...emptyCanvas(prev.bot, now), rev: prev.rev + 1, epoch: prev.epoch + 1, ...(prev.navigation && { navigation: prev.navigation }) }
}

// ---- taps

/** What the renderer reports for a tap (A2UI's action), as the daemon stores it. */
export interface Tap {
  name: string
  surfaceId: string
  sourceComponentId: string
  context: Record<string, unknown>
  /** When the daemon took it, ISO. (The page's own `timestamp` is not trusted.) */
  ts: string
  /** The canvas's epoch the tap was made on. */
  epoch: number
}

export interface TapLog {
  v: 1
  taps: Tap[]
}

export type TapInput = Omit<Tap, 'ts' | 'epoch'> & { epoch?: number; thread?: string }

/** A tap off the wire, or why not. */
export function parseTap(body: unknown): { ok: true; tap: TapInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'expected a JSON object: {name, surfaceId, sourceComponentId, context}' }
  const b = body as Record<string, unknown>
  for (const k of ['name', 'surfaceId', 'sourceComponentId'] as const) {
    if (typeof b[k] !== 'string' || !SHORT.test(b[k] as string)) return { ok: false, error: `${k} must be a short string` }
  }
  const context = b.context === undefined ? {} : b.context
  if (!context || typeof context !== 'object' || Array.isArray(context)) return { ok: false, error: 'context must be an object' }
  let json: string
  try {
    json = JSON.stringify(context)
  } catch {
    return { ok: false, error: 'context must be plain JSON' }
  }
  if (json.length > MAX_CONTEXT_BYTES) return { ok: false, error: `context is over ${MAX_CONTEXT_BYTES} bytes` }
  if (b.epoch !== undefined && (typeof b.epoch !== 'number' || !Number.isInteger(b.epoch))) return { ok: false, error: 'epoch must be a whole number' }
  if (b.thread !== undefined && typeof b.thread !== 'string') return { ok: false, error: 'thread must be a string' }
  return {
    ok: true,
    tap: {
      name: b.name as string, surfaceId: b.surfaceId as string, sourceComponentId: b.sourceComponentId as string,
      context: JSON.parse(json) as Record<string, unknown>,
      ...(b.epoch !== undefined ? { epoch: b.epoch as number } : {}),
      ...(b.thread !== undefined ? { thread: b.thread as string } : {}),
    },
  }
}

/** Why a tap is for nothing showing now, or null: the surface is on the canvas, with that component, and it is the content the page drew. */
export function staleTap(state: CanvasState, tap: Pick<TapInput, 'surfaceId' | 'sourceComponentId' | 'epoch' | 'name'>): string | null {
  if (state.kind === 'browser') {
    if (tap.epoch !== state.epoch) return 'the canvas has changed since that was drawn'
    if (tap.surfaceId === BROWSER_CONTROL_SURFACE && tap.name === BROWSER_CONTROL_EVENT && state.controls?.some(c => c.id === tap.sourceComponentId)) return null
    return 'that browser control is not on the canvas'
  }
  if (state.kind !== 'a2ui' || !state.messages) return 'nothing from a2ui is on the canvas'
  if (tap.epoch !== undefined && tap.epoch !== state.epoch) return 'the canvas has changed since that was drawn'
  const checked = validateA2ui(state.messages)
  const ids = checked.ok ? checked.surfaces[tap.surfaceId] : undefined
  if (!ids) return `surface "${tap.surfaceId}" is not on the canvas`
  if (!ids.includes(tap.sourceComponentId)) return `surface "${tap.surfaceId}" has no component "${tap.sourceComponentId}"`
  return null
}

/** The same tap again, within TAP_REPEAT_MS of the last one of its kind? */
export function isRepeatTap(taps: readonly Tap[], tap: Pick<Tap, 'name' | 'surfaceId' | 'sourceComponentId' | 'context'>, nowMs: number): boolean {
  const key = JSON.stringify([tap.name, tap.surfaceId, tap.sourceComponentId, tap.context])
  for (let i = taps.length - 1; i >= 0; i--) {
    const t = taps[i]!
    const at = Date.parse(t.ts)
    if (nowMs - at >= TAP_REPEAT_MS) continue
    if (JSON.stringify([t.name, t.surfaceId, t.sourceComponentId, t.context]) === key) return true
  }
  return false
}

/** The log with one more tap, the newest MAX_TAPS kept. */
export const pushTap = (taps: readonly Tap[], tap: Tap): Tap[] => [...taps, tap].slice(-MAX_TAPS)

/** What the bot is told, as a message from the person: one fixed shape, on one line. */
export function formatTap(tap: Pick<Tap, 'name' | 'sourceComponentId' | 'context'>): string {
  const flat = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
  let ctx = Object.keys(tap.context).length ? JSON.stringify(tap.context) : ''
  if (ctx.length > MAX_CONTEXT_CHARS) ctx = `${ctx.slice(0, MAX_CONTEXT_CHARS - 1)}…`
  return `[canvas tap: ${flat(tap.name)} on ${flat(tap.sourceComponentId)}${ctx ? ` — ${ctx}` : ''}]`
}

/** The taps made on what is showing now: the ones of this epoch, oldest first. */
export const tapsOnCanvas = (state: CanvasState, taps: readonly Tap[]): Tap[] => taps.filter(t => t.epoch === state.epoch).slice(-MAX_TAPS)

/** What the `read` action answers: what is showing, since when, and what was tapped on it. */
export function readResult(state: CanvasState, taps: readonly Tap[]): Record<string, unknown> {
  if (state.kind === 'none') return { showing: 'nothing' }
  return {
    showing: state.kind,
    ...(state.title ? { title: state.title } : {}),
    set_at: state.ts,
    ...(state.kind === 'view' ? { view: state.path } : state.kind === 'browser' ? { view: 'browser' } : { a2ui: state.messages }),
    ...(state.kind === 'browser' && state.controls ? { controls: state.controls } : {}),
    taps: tapsOnCanvas(state, taps).map(t => ({ name: t.name, surfaceId: t.surfaceId, sourceComponentId: t.sourceComponentId, context: t.context, at: t.ts })),
  }
}
