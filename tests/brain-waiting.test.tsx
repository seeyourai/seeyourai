// The waiting screen of the Brain page (src/ui/brain/Waiting.tsx), and a note being edited (NotePage.tsx), run for real: React on a page of plain objects, a given clock
// and a made-up server, so what a press does is tested with its timing, and what becomes of typed words when the page is left (leave-guard.ts). All names and notes are invented.

import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { NoteView, Proposal } from '../src/brain-api/owner/types.ts'
import { navigate } from '../src/ui/hooks.ts'
import { answerLeave, holdWords, mayLeave, onPop, unsavedWords } from '../src/ui/leave-guard.ts'

/** As much of a page as React and these screens use. */
class Node_ extends EventTarget {
  childNodes: Node_[] = []; parentNode: Node_ | null = null; attrs = new Map<string, string>(); style: Record<string, unknown> & { setProperty(): void } = { setProperty() {} }
  namespaceURI = 'http://www.w3.org/1999/xhtml'; data = ''; value = ''; defaultValue = ''
  constructor(readonly nodeType: number, readonly nodeName: string) { super() }
  get tagName() { return this.nodeName }
  get localName() { return this.nodeName.toLowerCase() }
  get ownerDocument(): unknown { return document }
  get firstChild() { return this.childNodes[0] ?? null }
  get lastChild() { return this.childNodes.at(-1) ?? null }
  get nextSibling(): Node_ | null { const c = this.parentNode?.childNodes; return c?.[c.indexOf(this) + 1] ?? null }
  get parentElement() { return this.parentNode }
  get nodeValue() { return this.data } set nodeValue(v: string) { this.data = v }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.childNodes.map(c => c.textContent).join('') }
  set textContent(v: string) { this.childNodes = []; if (v) this.appendChild(text(v)) }
  insertBefore(n: Node_, before: Node_ | null) { n.remove(); const i = before ? this.childNodes.indexOf(before) : this.childNodes.length; this.childNodes.splice(i, 0, n); n.parentNode = this; return n }
  appendChild(n: Node_) { return this.insertBefore(n, null) }
  removeChild(n: Node_) { this.childNodes = this.childNodes.filter(c => c !== n); n.parentNode = null; return n }
  remove() { this.parentNode?.removeChild(this) }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)) }
  removeAttribute(k: string) { this.attrs.delete(k) }
  getAttribute(k: string) { return this.attrs.get(k) ?? null }
  hasAttribute(k: string) { return this.attrs.has(k) }
  focus() {} blur() {} contains(n: Node_ | null): boolean { return !!n && (n === this || this.contains(n.parentNode)) }
  getRootNode() { return document }
  all(): Node_[] { return this.childNodes.flatMap(c => [c, ...c.all()]) }
}
const text = (v: string): Node_ => { const n = new Node_(3, '#text'); n.data = v; return n }

const NAMES = ['document', 'window', 'Element', 'HTMLElement', 'HTMLIFrameElement', 'Node', 'matchMedia', 'addEventListener', 'removeEventListener', 'fetch', 'IS_REACT_ACT_ENVIRONMENT', 'location', 'history', 'PopStateEvent'] as const
const g = globalThis as unknown as Record<string, unknown>
const before = new Map(NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]))
let body: Node_
let page: EventTarget
let act: typeof import('react').act
let mount: (what?: 'note') => Promise<{ html: Node_; done: () => Promise<void> }>
let now = 0
let items: Proposal[] = []
let note: NoteView = {
  agent: 'gardenbot', id: 'frost', title: 'Frost', line: 'When', type: 'project', topic: 'Garden', changed: '2026-12-01', age: '1 day', private: false, outdated: false, replaced_by: null, state: 'text', text: '', cut: false,
  hidden_characters: 0, can_edit: true, version: '1', outdated_since: null, written_by: { note: null, git: null }, made: null, links_out: [], links_in: [],
}
let answers: { id: string; yes: boolean; text?: string }[] = []
/** The browser's address and its history: Back is heard a moment after it is asked for, as in a browser. */
const where = { pathname: '/brain', search: '', origin: 'http://127.0.0.1' }
let entries: { url: string; state: unknown }[] = []
let at = 0
const show = (): void => { const u = new URL(entries[at]!.url, where.origin); where.pathname = u.pathname; where.search = u.search }
const startAt = (...urls: string[]): void => { entries = urls.map(url => ({ url, state: null })); at = entries.length - 1; show() }
const past = {
  get state() { return entries[at]?.state ?? null },
  pushState(state: unknown, _: string, url: string) { entries.splice(++at, Infinity, { url, state }); show() },
  replaceState(state: unknown, _: string, url: string) { entries[at] = { url, state }; show() },
  back() { setTimeout(() => { if (at > 0) { at--; show(); page.dispatchEvent(new Event('popstate')) } }) },
}
const here = (): string => where.pathname + where.search
const settle = (): void => { now += 600 }

beforeAll(async () => {
  page = new EventTarget()
  const doc = Object.assign(new Node_(9, '#document'), {
    createElement: (n: string) => new Node_(1, n.toUpperCase()), createElementNS: (_: string, n: string) => new Node_(1, n), createTextNode: text, createComment: (v: string) => { const n = new Node_(8, '#comment'); n.data = v; return n },
    querySelector: () => null, querySelectorAll: () => [], activeElement: null, visibilityState: 'visible', hidden: false, defaultView: page, documentElement: new Node_(1, 'HTML'),
  })
  body = new Node_(1, 'BODY')
  const win = Object.assign(page, { document: doc, HTMLIFrameElement: class {}, location: where, history: past, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), getSelection: () => null, setTimeout, clearTimeout })
  const put: Record<(typeof NAMES)[number], unknown> = {
    document: Object.assign(doc, { body }), window: win, Element: Node_, HTMLElement: Node_, HTMLIFrameElement: win.HTMLIFrameElement, Node: Node_, matchMedia: win.matchMedia, location: win.location, history: win.history,
    addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true, PopStateEvent: class extends Event {},
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      const to = String(url instanceof Request ? url.url : url)
      if (to.includes('/proposals')) return Response.json({ items })
      if (to.includes('/note?')) return Response.json(note)
      if (to.includes('/history?')) return Response.json({ agent: 'gardenbot', id: 'frost', kept: 'none', message: '', changes: [], next_cursor: null })
      if (to.includes('/edit')) {
        const e = JSON.parse(String(init?.body)) as { text: string; version: string }
        if (e.version !== note.version) return Response.json({ error: 'this note changed since you read it' }, { status: 409 })
        note = { ...note, text: e.text, version: `${note.version}+` }
        return Response.json({ agent: 'gardenbot', id: 'frost', message: 'Saved.', undo: null, committed: true, version: note.version })
      }
      if (!to.includes('/answer')) return Response.json({ bots: [] })
      const b = JSON.parse(String(init?.body)) as { id: string; yes: boolean; text?: string }
      answers.push({ id: b.id, yes: b.yes, ...(b.text === undefined ? {} : { text: b.text }) })
      items = items.filter(p => p.id !== b.id)
      return Response.json({ agent: 'gardenbot', id: b.id, answer: 'yes', message: 'Known.', undo: null })
    },
  }
  for (const n of NAMES) Object.defineProperty(globalThis, n, { value: put[n], configurable: true, writable: true })
  page.addEventListener('popstate', onPop) // first, as when the dashboard loads: a browser calls the window's listeners in the order they came
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { Waiting } = await import('../src/ui/brain/Waiting.tsx')
  act = React.act
  const { NotePage } = await import('../src/ui/brain/NotePage.tsx')
  mount = async what => {
    const html = new Node_(1, 'DIV')
    body.appendChild(html)
    const root = createRoot(html as never)
    await act(async () => { root.render(what ? React.createElement(NotePage, { agent: 'gardenbot', id: 'frost', onChanged: () => {} }) : React.createElement(Waiting, { agent: '', onChanged: () => {}, clock: () => now })) })
    await wait()
    return { html, done: async () => { await act(async () => root.unmount()); html.remove() } }
  }
})
afterAll(() => { for (const [n, d] of before) { if (d) Object.defineProperty(globalThis, n, d); else delete g[n] } })

const wait = (): Promise<void> => act(async () => { await new Promise(r => setTimeout(r, 5)) })
const key = async (k: string, repeat = false): Promise<void> => { await act(async () => { page.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: k, repeat })) }); await wait() }
const button = (html: Node_, label: string): Node_ => html.all().find(n => n.nodeName === 'BUTTON' && n.textContent.startsWith(label))!
/** What React was given for this element: a tap or typing, without a browser's own event path. */
const props = (n: Node_): Record<string, (e?: unknown) => void> => (n as unknown as Record<string, never>)[Object.keys(n).find(k => k.startsWith('__reactProps$'))!]!
const tap = async (html: Node_, label: string): Promise<void> => { await act(async () => props(button(html, label)).onClick!()); await wait() }
const again = async (): Promise<void> => { await act(async () => { page.dispatchEvent(new Event('online')) }); await wait() }

const card = (id: string, o: Partial<Proposal> = {}): Proposal => ({
  id, agent: 'gardenbot', kind: 'note', action: 'add', title: `note-${id}`, text: `Text of ${id}.`, before: null, why: '', from: 'the agent', chat: null, links: [], can_change: true, held: false,
  made: '2026-12-02T12:53:00Z', hidden_characters: 0, expired: false, version: 'v', saves: { summary: `Summary of ${id}`, type: 'project', topic: null, computer: 'local', private: false, loses_private: false }, ...o,
})
beforeEach(() => { items = [card('one'), card('two'), card('three')]; answers = []; now += 10_000; startAt('/brain', '/brain/gardenbot/frost') })

test('two quick presses of A answer one card; held down, and too soon after it appeared, none', async () => {
  const { html, done } = await mount()
  expect(html.textContent).toContain('Text of one.')
  await key('a')
  expect(answers).toEqual([])
  settle()
  await key('a', true)
  expect(answers).toEqual([])
  await key('a'); await key('a'); await tap(html, 'Accept')
  expect(answers).toEqual([{ id: 'one', yes: true }])
  expect(html.textContent).toContain('Text of two.')
  settle()
  await key('r')
  expect(answers.at(-1)).toEqual({ id: 'two', yes: false })
  await done()
})

test('outside text asks once more, in the page, and only for the text that was asked about', async () => {
  items = [card('one', { held: true, can_change: false }), card('two')]
  const { html, done } = await mount()
  settle(); await key('a'); await key('a')
  expect(answers).toEqual([])
  expect(html.textContent).toContain('Have you read all of it?')
  expect(html.textContent).toContain('Text of one.')
  // Its text changes while it asks: that is another question.
  items = [card('one', { held: true, can_change: false, text: 'Other text.', version: 'w' }), card('two')]
  await again(); settle()
  expect(html.textContent).not.toContain('Have you read all of it?')
  await key('a'); settle(); await tap(html, 'Yes, accept it')
  expect(answers).toEqual([{ id: 'one', yes: true }])
  await done()
})

test('words being typed: no key answers, a new card does not push in, and they outlive their card', async () => {
  const { html, done } = await mount()
  settle(); await key('e')
  const area = (): Node_ => html.all().find(n => n.nodeName === 'TEXTAREA')!
  await act(async () => props(area()).onChange!({ target: { value: 'My own words' } }))
  settle(); await key('a'); await key('r')
  expect(answers).toEqual([])
  items = [card('new'), card('one', { version: 'w' }), card('two')]
  await again()
  expect(html.textContent).toContain('2 of 3')
  expect(html.textContent).toContain("The agent's text changed while you were writing")
  items = [card('new'), card('two')]
  await again(); settle(); await key('a')
  expect(html.textContent).toContain('This is no longer waiting')
  expect(props(area()).value as unknown).toBe('My own words')
  expect(answers).toEqual([])
  await tap(html, 'Throw it away')
  expect(html.textContent).toContain('Text of two.')
  await done()
})

test('a note that changed while it was edited: nothing is written over, and the typed words can be gone on from', async () => {
  const { html, done } = await mount('note')
  const area = (): Node_ => html.all().find(n => n.nodeName === 'TEXTAREA')!
  await tap(html, 'Edit')
  await act(async () => props(area()).onChange!({ target: { value: 'My own words' } }))
  note = { ...note, line: 'Theirs', version: '2' }
  // Read again by itself (the network came back): still the text the edit was begun from.
  await again(); await tap(html, 'Save')
  expect(html.textContent).toContain('this note changed since you read it')
  await tap(html, 'Read it again')
  expect(html.textContent).toContain('Theirs')
  expect(html.textContent).toContain('your words were not saved')
  expect(props(area()).value as unknown).toBe('My own words')
  await tap(html, 'Go on from it')
  expect(html.textContent).not.toContain('your words were not saved')
  await tap(html, 'Save')
  expect(note).toMatchObject({ text: 'My own words', version: '2+' })
  await done()
})

const type = async (html: Node_, value: string): Promise<void> => { await act(async () => props(html.all().find(n => n.nodeName === 'TEXTAREA')!).onChange!({ target: { value } })) }
const go = async (url: string): Promise<void> => { await act(async () => navigate(url)); await wait() }
const answer = async (leave: boolean): Promise<void> => { await act(async () => answerLeave(leave)); await wait() }
/** Whether closing or reloading the tab would get the browser's question. */
const closingAsks = (): boolean => { const e = new Event('beforeunload', { cancelable: true }); page.dispatchEvent(e); return e.defaultPrevented }

test('nothing typed, or typed and put back: leaving never asks', async () => {
  const { html, done } = await mount('note')
  await tap(html, 'Edit')
  expect(closingAsks()).toBe(false)
  await type(html, 'Half a thought'); await type(html, note.text)
  expect([unsavedWords(), closingAsks()]).toEqual([false, false])
  await go('/brain?view=search')
  expect(here()).toBe('/brain?view=search')
  await done()
})

test('words in a note: a link waits for an answer, keeping stays with them, leaving goes', async () => {
  const { html, done } = await mount('note')
  await tap(html, 'Edit'); await type(html, 'Half a thought')
  expect(closingAsks()).toBe(true)
  await go('/brain/gardenbot/beans')
  expect([here(), entries.length]).toEqual(['/brain/gardenbot/frost', 2])
  await answer(false)
  expect([here(), unsavedWords(), props(html.all().find(n => n.nodeName === 'TEXTAREA')!).value as unknown]).toEqual(['/brain/gardenbot/frost', true, 'Half a thought'])
  await go('/brain/gardenbot/beans'); await answer(true)
  expect([here(), entries.length, closingAsks()]).toEqual(['/brain/gardenbot/beans', 3, false])
  await done()
})

test('Back with words typed: nothing else hears it, the page stays, and leaving goes back', async () => {
  let heard = 0
  const hear = (): void => { heard++ }
  // Listening before the edit began, as the app's own reader of the address does.
  page.addEventListener('popstate', hear)
  const { html, done } = await mount('note')
  await tap(html, 'Edit'); await type(html, 'Half a thought')
  past.back(); await wait()
  expect([here(), heard, entries.length]).toEqual(['/brain/gardenbot/frost', 0, 2])
  await answer(false)
  expect(here()).toBe('/brain/gardenbot/frost')
  past.back(); await wait(); await answer(true)
  expect([here(), heard]).toEqual(['/brain', 1])
  page.removeEventListener('popstate', hear)
  await done()
})

test('a changed proposal, and words kept after it left the list, are asked about; Cancel lets them go', async () => {
  startAt('/brain?view=waiting')
  const { html, done } = await mount()
  settle(); await key('e')
  expect(closingAsks()).toBe(false)
  await type(html, 'Half a thought')
  await go('/brain?view=waiting&agent=gardenbot')
  expect(here()).toBe('/brain?view=waiting')
  await answer(false)
  items = [card('two')]
  await again()
  expect(html.textContent).toContain('This is no longer waiting')
  await go('/brain')
  expect(here()).toBe('/brain?view=waiting')
  await answer(false); await tap(html, 'Throw it away')
  settle(); await key('e'); await type(html, 'Other words'); await tap(html, 'Cancel')
  await go('/brain')
  expect(here()).toBe('/brain')
  await done()
})

test('the same address is no leaving, and each holder of words counts', () => {
  const [one, two] = [holdWords(), holdWords()]
  expect(mayLeave(here(), () => {})).toBe(true)
  one()
  expect(mayLeave('/brain', () => {})).toBe(false)
  answerLeave(false)
  two()
  expect([unsavedWords(), closingAsks(), mayLeave('/brain', () => {})]).toEqual([false, false, true])
})
