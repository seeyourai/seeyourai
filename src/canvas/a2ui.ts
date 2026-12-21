// What a bot may draw on the canvas as `a2ui`: A2UI 1.0 messages (https://a2ui.org), checked
// before anything is stored or drawn. Pure and package-free: the bot's channel server runs it
// when the tool is called (and answers the bot with the first thing wrong), and the page runs
// it again on what it is about to draw, so a canvas file written by anything else is held to
// the same rules.
//
// WHY NOT THE RENDERER'S OWN CHECK. @a2ui/web_core's MessageProcessor is what draws, but it is
// a package (about 700 KB, with zod and lit behind it) and a channel server loads no packages
// (tests/lean-processes.test.ts); a bot keeps its server for as long as it runs. So this file
// checks the structure by itself, and tests/canvas-a2ui.test.ts runs both over the same
// payloads to keep them agreeing. What this does not see (a Text whose `text` is a number) the
// page's processor still throws on; the page then says it could not draw it.
//
// THE CATALOG. Only what a glanceable pane needs, and nothing that reaches off the page:
//   Text, Image, Row, Column, List, Card, Tabs, Divider, Button, and our own Metric, Bars, Badge, Item,
//   Link, Section and Markdown. Text takes the heading variants h1-h5 (A2UI 0.9's names; 1.0's basic catalog kept only
//   caption and body) and 0.8's `usageHint` as another name for `variant`; a Card may have a title.
//   No Video or AudioPlayer (a bot's way to play sound is its voice), no inputs (a tap is the
//   only thing that goes back), no Modal, no Icon (its glyphs come from a font file).
// Three more rules keep a payload from leaving the page:
//   - an Image's url is a LITERAL, https or a path of this dashboard: never a data binding (it
//     could then be changed to anything with a data update), never a data: or javascript: url;
//   - no function call anywhere in a component (`openUrl` is a function, and would open any
//     address in a new tab): a Button's action is an `event` only;
//   - a component id and a surface id are identifiers, as the renderer demands: a bad one draws nothing.
//   - a Markdown's text is a LITERAL too (never a binding); its links are https only and its pictures wait for nothing
//     but are https only, with no referrer;
//   - a link is https only, LITERAL (never a binding), and opens in a new tab with no opener and no
//     referrer: a Link {text?, url}, or a bare https address inside a Text, which the page draws as one.

/** The one catalog a canvas surface uses: the basic catalog above, plus Metric (ui/canvas/a2ui-catalog.tsx). */
export const CANVAS_CATALOG_ID = 'seeyourai.com:canvas-v1'
/** The standard catalog's id: what a bot that knows A2UI will write; it is read as ours. */
const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

/** The most the stored messages may be, in bytes of JSON. */
export const MAX_A2UI_BYTES = 256 * 1024
export const MAX_MESSAGES = 300
export const MAX_SURFACES = 6
export const MAX_COMPONENTS = 400
export const MAX_BARS = 40
const MAX_STRING = 4000
/** A Markdown part's text may be a page long. */
export const MAX_MARKDOWN = 16000
const MAX_NAME = 64

export type A2uiMessage = Record<string, unknown>

export type A2uiCheck =
  | { ok: true; messages: A2uiMessage[]; surfaces: Record<string, string[]> }
  | { ok: false; error: string }

/** UAX #31, what the renderer accepts as an id: letters, digits and `_`, not starting with a digit. */
const IDENT = /^[\p{ID_Start}_][\p{ID_Continue}]*$/u
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

class Bad extends Error {}
const bad = (msg: string): never => { throw new Bad(msg) }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** An id of a surface or a component. */
export const isIdentifier = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_NAME && IDENT.test(v)

/** A link a canvas may show: an https address with a host, nothing hidden in it. */
export function safeLinkUrl(v: unknown): boolean {
  if (typeof v !== 'string' || !v || v.length > 2000 || CONTROL.test(v) || v !== v.trim() || /\s/.test(v) || v.includes('\\')) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password
  } catch {
    return false
  }
}

/** A Text cut into plain runs and the bare https addresses in it (a full stop or bracket after one is not part of it); anything else stays text. */
export function linkParts(text: string): ({ text: string } | { url: string })[] {
  const out: ({ text: string } | { url: string })[] = []
  let last = 0
  for (const m of text.matchAll(/https:\/\/[^\s<>"'`]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]}]+$/, '')
    if (!safeLinkUrl(url)) continue
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ url })
    last = m.index + url.length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

/** An image address a canvas may load: https, or a path of this dashboard. */
export function safeImageUrl(v: unknown): boolean {
  if (typeof v !== 'string' || !v || v.length > 2000 || CONTROL.test(v) || v !== v.trim() || /\s/.test(v)) return false
  if (v.startsWith('/')) return !v.startsWith('//') && !v.includes('\\')
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password && !v.includes('\\')
  } catch {
    return false
  }
}

// ---- values

const isBinding = (v: unknown): boolean => isObj(v) && Object.keys(v).length === 1 && typeof v['@path'] === 'string' && (v['@path'] as string).length <= MAX_NAME * 4

function dynString(v: unknown, at: string): void {
  if (typeof v === 'string') {
    if (v.length > MAX_STRING) bad(`${at}: text is longer than ${MAX_STRING} characters`)
    return
  }
  if (!isBinding(v)) bad(`${at} must be a string, or {"@path": "/data/path"}`)
}
function dynNumber(v: unknown, at: string): void {
  if (typeof v === 'number' && Number.isFinite(v)) return
  if (!isBinding(v)) bad(`${at} must be a number, or {"@path": "/data/path"}`)
}
function oneOf(v: unknown, allowed: readonly string[], at: string): void {
  if (typeof v !== 'string' || !allowed.includes(v)) bad(`${at} must be one of ${allowed.join(', ')}`)
}
function idRef(v: unknown, at: string, refs: string[]): void {
  if (!isIdentifier(v)) bad(`${at} must be a component id (letters, digits and _ only; no dashes)`)
  refs.push(v as string)
}
function children(v: unknown, at: string, refs: string[]): void {
  if (Array.isArray(v)) {
    if (v.length > 100) bad(`${at} has more than 100 children`)
    v.forEach((c, i) => idRef(c, `${at}[${i}]`, refs))
  } else if (isObj(v) && typeof v.path === 'string' && Object.keys(v).every(k => k === 'componentId' || k === 'path')) {
    idRef(v.componentId, `${at}.componentId`, refs)
  } else bad(`${at} must be a list of component ids, or {"componentId": "…", "path": "/list"}`)
}

/** An action's context: plain data, or bindings, and no function call. */
function plainData(v: unknown, at: string, depth = 0): void {
  if (depth > 6) bad(`${at} is nested too deeply`)
  if (Array.isArray(v)) return v.forEach((x, i) => plainData(x, `${at}[${i}]`, depth + 1))
  if (isObj(v)) {
    if (isBinding(v)) return
    for (const [k, x] of Object.entries(v)) {
      if (k.startsWith('@')) bad(`${at}: "${k}" is not allowed`)
      plainData(x, `${at}.${k}`, depth + 1)
    }
    return
  }
  if (typeof v === 'string' && v.length > MAX_STRING) bad(`${at} is longer than ${MAX_STRING} characters`)
}

/** A function call, wherever it hides in a component: `{call: "name", args}` or `functionCall`. */
function noCalls(v: unknown, at: string, depth = 0): void {
  if (depth > 12) bad(`${at} is nested too deeply`)
  if (Array.isArray(v)) return v.forEach((x, i) => noCalls(x, `${at}[${i}]`, depth + 1))
  if (!isObj(v)) return
  for (const [k, x] of Object.entries(v)) {
    if (k === 'functionCall' || k === '@call' || (k === 'call' && typeof x === 'string')) {
      bad(`${at}: function calls are not supported on the canvas (found "${k}"). Use a literal, a data binding, or a Button with an event action`)
    }
    noCalls(x, `${at}.${k}`, depth + 1)
  }
}

function action(v: unknown, at: string): void {
  if (!isObj(v) || !isObj(v.event) || Object.keys(v).length !== 1) {
    return bad(`${at} must be {"event": {"name": "…", "context": {…}}}. Only event actions are supported`)
  }
  const e = v.event
  for (const k of Object.keys(e)) if (!['name', 'context', 'userMessage'].includes(k)) bad(`${at}.event: "${k}" is not allowed`)
  if (typeof e.name !== 'string' || !e.name || e.name.length > MAX_NAME || CONTROL.test(e.name)) bad(`${at}.event.name must be a short string`)
  if (e.userMessage !== undefined) dynString(e.userMessage, `${at}.event.userMessage`)
  if (e.context !== undefined) {
    if (!isObj(e.context)) bad(`${at}.event.context must be an object`)
    plainData(e.context, `${at}.event.context`)
  }
}

// ---- components

type Check = (v: unknown, at: string, refs: string[]) => void
const str: Check = (v, at) => dynString(v, at)
/** The text of a Markdown: a LITERAL up to MAX_MARKDOWN characters, never a data binding (a data update could then swap in any document, as with a link). */
const markdown: Check = (v, at) => {
  if (typeof v !== 'string') bad(`${at} must be a literal string (no data binding)`)
  else if (v.length > MAX_MARKDOWN) bad(`${at}: text is longer than ${MAX_MARKDOWN} characters`)
}
const num: Check = (v, at) => dynNumber(v, at)
const child: Check = (v, at, refs) => idRef(v, at, refs)
const kids: Check = children
const choice = (...allowed: string[]): Check => (v, at) => oneOf(v, allowed, at)
const url: Check = (v, at) => {
  if (!safeImageUrl(v)) bad(`${at} must be a literal https:// address or a path of this dashboard starting with "/" (no data binding, no data: or javascript:)`)
}
const link: Check = (v, at) => {
  if (!safeLinkUrl(v)) bad(`${at} must be a literal https:// address (no data binding, no http:, no javascript:)`)
}
const tabs: Check = (v, at, refs) => {
  if (!Array.isArray(v) || !v.length || v.length > 12) return bad(`${at} must be a list of 1-12 {"title", "child"}`)
  v.forEach((t, i) => {
    if (!isObj(t) || Object.keys(t).some(k => k !== 'title' && k !== 'child')) bad(`${at}[${i}] must be {"title": "…", "child": "<id>"}`)
    const tab = t as Record<string, unknown>
    dynString(tab.title, `${at}[${i}].title`)
    idRef(tab.child, `${at}[${i}].child`, refs)
  })
}

/** Bars: a list of {label, value, note?}, drawn as bars (no charting library: a bar is a width). */
const bars: Check = (v, at) => {
  if (!Array.isArray(v) || !v.length || v.length > MAX_BARS) return bad(`${at} must be a list of 1-${MAX_BARS} {"label": "…", "value": 3, "note": "…"}`)
  v.forEach((b, i) => {
    if (!isObj(b) || Object.keys(b).some(k => k !== 'label' && k !== 'value' && k !== 'note')) bad(`${at}[${i}] must be {"label", "value", "note"?}`)
    const bar = b as Record<string, unknown>
    dynString(bar.label, `${at}[${i}].label`)
    dynNumber(bar.value, `${at}[${i}].value`)
    if (bar.note !== undefined) dynString(bar.note, `${at}[${i}].note`)
  })
}
/** The tones of a Badge, and of an Item's badge: the dashboard's own (ui/components/ui/badge.tsx). */
export const TONES = ['outline', 'brand', 'ok', 'info', 'warn', 'attention', 'dashed']

/** Text's variants: headings h1-h5 (A2UI 0.9's names), body and caption. */
export const TEXT_VARIANTS = ['h1', 'h2', 'h3', 'h4', 'h5', 'body', 'caption']
/** A Metric's change, for its arrow and colour. */
export const TRENDS = ['up', 'down', 'flat']
/** Whether a Metric's change is good news (green) or bad (red); without it up is good and down is bad. A smaller download going down is good. */
export const DELTA_TONES = ['good', 'bad', 'neutral']

const JUSTIFY = ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch']
const ALIGN = ['start', 'center', 'end', 'stretch']

/** Each component: its props, whether each is required, and how it is checked. */
const COMPONENTS: Record<string, Record<string, { check: Check; required?: true }>> = {
  // usageHint: A2UI 0.8's name for the same thing; when both are given, variant wins.
  Text: { text: { check: str, required: true }, variant: { check: choice(...TEXT_VARIANTS) }, usageHint: { check: choice(...TEXT_VARIANTS) } },
  Image: {
    url: { check: url, required: true }, description: { check: str },
    fit: { check: choice('contain', 'cover', 'fill', 'none', 'scaleDown') },
    variant: { check: choice('icon', 'avatar', 'smallFeature', 'mediumFeature', 'largeFeature', 'header') },
  },
  Row: { children: { check: kids, required: true }, justify: { check: choice(...JUSTIFY) }, align: { check: choice(...ALIGN) } },
  Column: { children: { check: kids, required: true }, justify: { check: choice(...JUSTIFY) }, align: { check: choice(...ALIGN) } },
  List: { children: { check: kids, required: true }, direction: { check: choice('vertical', 'horizontal') }, align: { check: choice(...ALIGN) } },
  Card: { child: { check: child, required: true }, title: { check: str }, description: { check: str } },
  Tabs: { tabs: { check: tabs, required: true } },
  Divider: { axis: { check: choice('horizontal', 'vertical') } },
  Button: { child: { check: child, required: true }, variant: { check: choice('default', 'primary', 'borderless') }, action: { check: action, required: true } },
  // Ours: a headline number (ui/canvas/a2ui-catalog.tsx; Bars, Badge and Item below).
  Metric: { label: { check: str, required: true }, value: { check: str, required: true }, note: { check: str }, delta: { check: str }, trend: { check: choice(...TRENDS) }, deltaTone: { check: choice(...DELTA_TONES) } },
  // Ours: bars with a label and a number each, a small status label, and a row with a title, a line under it and a label at its end.
  Bars: { items: { check: bars, required: true }, max: { check: num }, unit: { check: str } },
  Badge: { text: { check: str, required: true }, tone: { check: choice(...TONES) } },
  Item: { title: { check: str, required: true }, description: { check: str }, badge: { check: str }, tone: { check: choice(...TONES) } },
  // Ours: a link that opens in a new tab (https only), and a titled group with a small line above and under its title.
  Link: { url: { check: link, required: true }, text: { check: str } },
  Section: { title: { check: str, required: true }, eyebrow: { check: str }, description: { check: str }, children: { check: kids, required: true } },
  // Ours: a document as Markdown (the chat's safe renderer: no HTML, https links only).
  Markdown: { text: { check: markdown, required: true } },
}
export const CANVAS_COMPONENTS: readonly string[] = Object.keys(COMPONENTS)

/** Every component has these besides its own props. `weight` is flex-grow, set under a Row or Column. */
const COMMON: Record<string, Check> = {
  weight: num,
  '@accessibility': (v, at) => {
    if (!isObj(v)) return bad(`${at} must be an object`)
    for (const [k, x] of Object.entries(v)) {
      if (k === 'label' || k === 'description') dynString(x, `${at}.${k}`)
      else if (k === 'live') oneOf(x, ['off', 'polite', 'assertive'], `${at}.live`)
      else if (k === 'hidden') { if (typeof x !== 'boolean') bad(`${at}.hidden must be true or false`) }
      else bad(`${at}: "${k}" is not allowed`)
    }
  },
}

/** One component, checked; the ids it points at are added to `refs`. */
function component(c: unknown, at: string, refs: string[]): string {
  if (!isObj(c)) return bad(`${at} must be an object`)
  if (!isIdentifier(c.id)) bad(`${at}.id must be an identifier: letters, digits and _ only, not starting with a digit. Dashes draw nothing ("${String(c.id).slice(0, 40)}")`)
  const id = c.id as string
  const where = `component "${id}"`
  const kind = c.component
  if (typeof kind !== 'string' || !COMPONENTS[kind]) {
    return bad(`${where}: component must be one of ${CANVAS_COMPONENTS.join(', ')}${typeof kind === 'string' ? ` (not "${kind.slice(0, 30)}")` : ''}`)
  }
  noCalls(c, where)
  const props = COMPONENTS[kind]!
  for (const [k, v] of Object.entries(c)) {
    if (k === 'id' || k === 'component') continue
    const check = props[k]?.check ?? COMMON[k]
    if (!check) bad(`${where} (${kind}): "${k}" is not a property of ${kind}. It has: ${Object.keys(props).join(', ')}`)
    check!(v, `${where}.${k}`, refs)
  }
  for (const [k, p] of Object.entries(props)) if (p.required && c[k] === undefined) bad(`${where} (${kind}) needs "${k}"`)
  return id
}

// ---- messages

interface Surface {
  components: Map<string, string[]>
}

/** Every reference points at a component of the surface, and the tree from `root` has no loop. */
function checkTree(surfaceId: string, s: Surface): void {
  if (!s.components.has('root')) bad(`surface "${surfaceId}" has no component with id "root"; the tree starts there`)
  for (const [id, refs] of s.components) {
    for (const r of refs) if (!s.components.has(r)) bad(`component "${id}" points at "${r}", which surface "${surfaceId}" does not have`)
  }
  const state = new Map<string, 1 | 2>()
  const walk = (id: string): void => {
    if (state.get(id) === 2) return
    if (state.get(id) === 1) bad(`component "${id}" contains itself (a loop in surface "${surfaceId}")`)
    state.set(id, 1)
    for (const r of s.components.get(id) ?? []) walk(r)
    state.set(id, 2)
  }
  walk('root')
}

/**
 * Check a whole message list: every message well formed and its surface created first, then
 * each surface's tree. On success the messages come back copied, each createSurface naming
 * our catalog, and the component ids of each surface, for the tap route.
 */
export function validateA2ui(input: unknown): A2uiCheck {
  try {
    if (!Array.isArray(input) || !input.length) return bad('a2ui must be a non-empty array of A2UI 1.0 messages (createSurface, updateComponents, updateDataModel)')
    if (input.length > MAX_MESSAGES) bad(`a2ui has ${input.length} messages; the most is ${MAX_MESSAGES}`)
    let json: string
    try {
      json = JSON.stringify(input)
    } catch {
      return bad('a2ui must be plain JSON')
    }
    const bytes = new TextEncoder().encode(json).length
    if (bytes > MAX_A2UI_BYTES) bad(`a2ui is ${Math.ceil(bytes / 1024)} KB; the most the canvas keeps is ${MAX_A2UI_BYTES / 1024} KB. Send less, or start over with a fresh createSurface`)
    const messages = JSON.parse(json) as unknown[]
    const surfaces = new Map<string, Surface>()
    messages.forEach((m, i) => {
      const at = `message ${i + 1}`
      if (!isObj(m)) return bad(`${at} must be an object`)
      if (m.version !== '1.0') bad(`${at}: "version" must be "1.0"`)
      const kinds = Object.keys(m).filter(k => k !== 'version')
      if (kinds.length !== 1) return bad(`${at} must have "version" and exactly one of createSurface, updateComponents, updateDataModel`)
      const kind = kinds[0]!
      const body = m[kind]
      if (!isObj(body)) return bad(`${at}: "${kind}" must be an object`)
      if (!isIdentifier(body.surfaceId)) bad(`${at}: surfaceId must be an identifier: letters, digits and _ only (no dashes)`)
      const sid = body.surfaceId as string
      const addComponents = (list: unknown) => {
        const s = surfaces.get(sid)!
        if (!Array.isArray(list) || !list.length) bad(`${at}: components must be a non-empty list`)
        for (const [j, c] of (list as unknown[]).entries()) {
          const refs: string[] = []
          const id = component(c, `${at}.components[${j}]`, refs)
          s.components.set(id, refs)
        }
        if (s.components.size > MAX_COMPONENTS) bad(`surface "${sid}" has ${s.components.size} components; the most is ${MAX_COMPONENTS}`)
      }
      if (kind === 'createSurface') {
        for (const k of Object.keys(body)) if (!['surfaceId', 'catalogId', 'components', 'dataModel', 'sendDataModel'].includes(k)) bad(`${at}: createSurface has no "${k}" here`)
        if (surfaces.has(sid)) bad(`${at}: surface "${sid}" is created twice`)
        if (surfaces.size >= MAX_SURFACES) bad(`${at}: more than ${MAX_SURFACES} surfaces`)
        if (body.catalogId !== undefined && body.catalogId !== CANVAS_CATALOG_ID && body.catalogId !== BASIC_CATALOG_ID) {
          bad(`${at}: catalogId must be omitted, or "${BASIC_CATALOG_ID}"; the canvas has one catalog (${CANVAS_COMPONENTS.join(', ')})`)
        }
        if (body.dataModel !== undefined && !isObj(body.dataModel)) bad(`${at}: dataModel must be an object`)
        body.catalogId = CANVAS_CATALOG_ID
        surfaces.set(sid, { components: new Map() })
        if (body.components !== undefined) addComponents(body.components)
      } else if (kind === 'updateComponents') {
        for (const k of Object.keys(body)) if (k !== 'surfaceId' && k !== 'components') bad(`${at}: updateComponents has no "${k}"`)
        if (!surfaces.has(sid)) bad(`${at}: surface "${sid}" has not been created; send createSurface first`)
        addComponents(body.components)
      } else if (kind === 'updateDataModel') {
        for (const k of Object.keys(body)) if (k !== 'surfaceId' && k !== 'path' && k !== 'value') bad(`${at}: updateDataModel has no "${k}"`)
        if (!surfaces.has(sid)) bad(`${at}: surface "${sid}" has not been created; send createSurface first`)
        if (!('value' in body)) bad(`${at}: updateDataModel needs "value" (null deletes)`)
        if (body.path !== undefined && (typeof body.path !== 'string' || (body.path !== '' && !body.path.startsWith('/')) || body.path.length > 256)) bad(`${at}: path must be a JSON pointer like "/open"`)
      } else {
        bad(`${at}: only createSurface, updateComponents and updateDataModel are supported (not "${kind}"). To take everything down, use the canvas tool's clear`)
      }
    })
    const out: Record<string, string[]> = {}
    for (const [sid, s] of surfaces) {
      checkTree(sid, s)
      out[sid] = [...s.components.keys()]
    }
    return { ok: true, messages: messages as A2uiMessage[], surfaces: out }
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message }
    throw e
  }
}

/** The surface ids a message list creates. Cheap, for when the list is already checked. */
export function surfaceIds(messages: readonly A2uiMessage[]): string[] {
  return messages.flatMap(m => (isObj(m.createSurface) && typeof m.createSurface.surfaceId === 'string' ? [m.createSurface.surfaceId] : []))
}
