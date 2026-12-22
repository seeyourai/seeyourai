// The built-in check: what a job may ask of it (`look`), checked before anything runs, and how it is put in place.
//
//   { serve: 'dist', pages: [{ path: '/', steps: [{ click: 'Play' }, { wait: '#board' }, { shot: 'board' }] }] }
//
// The pages are opened by look-pages.ts, inside the check's sandbox (check-phase.ts), never in the worker. What the job gave goes to
// it in a file; the command line that starts it is the same for every job. Every refusal names the page and the step.

import { constants } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compiledBinary } from '../lib/core/assets.ts'
import { setupRunProblem } from './job-setup.ts'

export const LOOK_LIMITS = {
  /** The whole built-in check, seconds: a 3D page drawn without a graphics card takes most of a minute. */
  timeoutSec: 10 * 60,
  /** Kept back from that to write the report. */
  spareMs: 15_000,
  pages: 20,
  steps: 60,
  /** What a check may give back (CHECK_LIMITS.files.files). The report is in the check's log, so pictures may use all of it. */
  pictures: 20,
  bytes: 64 * 1024,
  /** One page, when it names no limit of its own. */
  pageMs: 120_000,
  /** One step that waits for something, when it names no limit. */
  stepMs: 30_000,
  width: [200, 3840],
  height: [200, 5000],
} as const

export type Point = [number, number]
export interface Key { key: string; code: string; vk: number; text?: string }
/** A target is a CSS selector, or words that show on the page (`text=` says so outright). */
export type LookAct =
  | { do: 'click'; target: string; limit: number }
  | { do: 'type'; target: string; text: string; limit: number }
  | { do: 'wait'; target: string; limit: number }
  | { do: 'sleep'; ms: number }
  | { do: 'tap'; at: Point }
  | { do: 'drag'; from: Point; to: Point; hold: number }
  | { do: 'press'; key: Key }
  | { do: 'holdKey'; key: Key; ms: number }
  | { do: 'holdPoint'; at: Point; ms: number }
  | { do: 'shot'; file: string }
/** `said`: the step as the job wrote it, with its place, for the report. */
export type LookStep = LookAct & { said: string }
export interface LookPage { path: string; width: number; height: number; touch: boolean; storage: Record<string, string>; limit: number; file: string; steps: LookStep[] }
export interface LookAsk { serve: string; pages: LookPage[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const show = (v: unknown): string => { const s = JSON.stringify(v) ?? String(v); return s.length > 100 ? `${s.slice(0, 100)}…` : s }
const has = (o: object, k: string): boolean => Object.hasOwn(o, k)

const NAMED_KEYS: Record<string, [vk: number, text?: string]> = {
  Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Insert: [45], Home: [36], End: [35], PageUp: [33], PageDown: [34],
  ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], Shift: [16], Control: [17], Alt: [18], Meta: [91],
}
const SIDED = ['Shift', 'Control', 'Alt', 'Meta']
/** Signs by their place on a US keyboard: plain, with Shift, code, key number. */
const SIGNS: [string, string, string, number][] = [
  [';', ':', 'Semicolon', 186], ['=', '+', 'Equal', 187], [',', '<', 'Comma', 188], ['-', '_', 'Minus', 189], ['.', '>', 'Period', 190], ['/', '?', 'Slash', 191],
  ['`', '~', 'Backquote', 192], ['[', '{', 'BracketLeft', 219], ['\\', '|', 'Backslash', 220], [']', '}', 'BracketRight', 221], ['\'', '"', 'Quote', 222],
]

/** A key by its name (`Enter`, `ArrowLeft`), its place (`KeyW`, `Digit1`, `Space`) or the character it types; null when there is none. */
export function keyOf(name: unknown): Key | null {
  if (typeof name !== 'string') return null
  if (name === ' ' || name === 'Space') return { key: ' ', code: 'Space', vk: 32, text: ' ' }
  if (has(NAMED_KEYS, name)) {
    const [vk, text] = NAMED_KEYS[name]!
    return { key: name, code: SIDED.includes(name) ? `${name}Left` : name, vk, ...(text ? { text } : {}) }
  }
  const fn = /^F([1-9]|1[0-2])$/.exec(name)
  if (fn) return { key: name, code: name, vk: 111 + Number(fn[1]) }
  const placed = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(name)
  const c = placed ? (placed[1]?.toLowerCase() ?? placed[2]!) : name
  if (/^[a-zA-Z]$/.test(c)) return { key: c, code: `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0), text: c }
  if (/^[0-9]$/.test(c)) return { key: c, code: `Digit${c}`, vk: c.charCodeAt(0), text: c }
  const sign = SIGNS.find(s => s[0] === c || s[1] === c)
  return sign ? { key: c, code: sign[2], vk: sign[3], text: c } : null
}

const STEP_KEYS: Record<string, string[]> = { click: ['limit'], type: ['limit'], wait: ['limit'], tap: [], drag: ['hold'], press: [], hold: ['ms'], shot: [] }
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/
const NAME_RULE = 'letters, digits, - and _ only, at most 60'

/** Thrown inside parseLook only: the first thing that is wrong. */
class Bad extends Error {}
const bad = (why: string): never => { throw new Bad(why) }

function whole(v: unknown, what: string, min: number, max: number): number {
  return Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : bad(`${what} must be a whole number from ${min} to ${max}, not ${show(v)}`)
}
function known(o: Record<string, unknown>, keys: readonly string[], what = ''): void {
  const k = Object.keys(o).find(x => !keys.includes(x))
  if (k !== undefined) bad(`${what}unknown key ${show(k)} (allowed: ${keys.join(', ')})`)
}
function targetOf(v: unknown, what: string): string {
  return typeof v === 'string' && v.replace(/^text=/, '').trim() && v.length <= 500 ? v : bad(`${what} must be a selector or words that show on the page, not ${show(v)}`)
}

type PageSize = Pick<LookPage, 'width' | 'height' | 'limit'>
function pointOf(v: unknown, what: string, p: PageSize): Point {
  if (!Array.isArray(v) || v.length !== 2 || !v.every(n => typeof n === 'number' && Number.isFinite(n))) return bad(`${what} must be a point [x, y], not ${show(v)}`)
  const [x, y] = v as Point
  return x >= 0 && y >= 0 && x < p.width && y < p.height ? [x, y] : bad(`${what} ${show(v)} is outside the page (${p.width}x${p.height})`)
}
const keyAt = (v: unknown, what: string): Key => keyOf(v) ?? bad(`${what}: there is no key ${show(v)} (a character, or a name such as Enter, Space, ArrowLeft, KeyW)`)

function stepOf(v: unknown, p: PageSize, shotFile: (name: unknown) => string): LookAct {
  if (!isObj(v)) return bad(`must be an object such as {"click": "Play"}, not ${show(v)}`)
  // `hold` is a step, and also what a drag does at its end.
  const names = Object.keys(v).filter(k => has(STEP_KEYS, k) && !(k === 'hold' && has(v, 'drag')))
  if (names.length !== 1) return bad(names.length ? `one thing in a step, not ${names.join(' and ')}` : `unknown step ${show(v)} (allowed: ${Object.keys(STEP_KEYS).join(', ')})`)
  const name = names[0]!
  known(v, [name, ...STEP_KEYS[name]!])
  const limit = (): number => v.limit === undefined ? Math.min(LOOK_LIMITS.stepMs, p.limit) : whole(v.limit, 'limit (milliseconds)', 1, p.limit)
  switch (name) {
    case 'click': return { do: 'click', target: targetOf(v.click, 'click'), limit: limit() }
    case 'type': {
      const t = v.type
      if (!Array.isArray(t) || t.length !== 2 || typeof t[1] !== 'string') return bad(`type must be [selector, text], not ${show(t)}`)
      return { do: 'type', target: targetOf(t[0], 'type'), text: t[1], limit: limit() }
    }
    case 'wait':
      if (typeof v.wait !== 'number') return { do: 'wait', target: targetOf(v.wait, 'wait'), limit: limit() }
      if (v.limit !== undefined) return bad('limit goes with a wait for a selector or words, not with a time')
      return { do: 'sleep', ms: whole(v.wait, 'wait (milliseconds)', 0, p.limit) }
    case 'tap': return { do: 'tap', at: pointOf(v.tap, 'tap', p) }
    case 'drag': {
      const d = v.drag
      if (!Array.isArray(d) || d.length !== 2) return bad(`drag must be [[x, y], [x, y]], not ${show(d)}`)
      return { do: 'drag', from: pointOf(d[0], 'drag from', p), to: pointOf(d[1], 'drag to', p), hold: v.hold === undefined ? 0 : whole(v.hold, 'hold (milliseconds)', 0, p.limit) }
    }
    case 'press': return { do: 'press', key: keyAt(v.press, 'press') }
    case 'hold': {
      const ms = whole(v.ms, 'ms', 1, p.limit)
      return Array.isArray(v.hold) ? { do: 'holdPoint', at: pointOf(v.hold, 'hold', p), ms } : { do: 'holdKey', key: keyAt(v.hold, 'hold'), ms }
    }
    default: return { do: 'shot', file: shotFile(v.shot) }
  }
}

const PAGE_KEYS = ['path', 'width', 'height', 'name', 'wait', 'steps', 'touch', 'storage', 'limit']

/** What the job asked to look at, or the first thing that is wrong with it. Pure. */
export function parseLook(v: unknown): { ok: true; look: LookAsk } | { ok: false; error: string } {
  let at = ''
  try {
    if (!isObj(v)) return bad('look must be an object with serve and pages')
    if (Buffer.byteLength(JSON.stringify(v)) > LOOK_LIMITS.bytes) bad(`larger than ${LOOK_LIMITS.bytes / 1024} KB`)
    known(v, ['serve', 'pages'])
    const why = setupRunProblem(v.serve)
    if (why) bad(`serve ${why.replace('a non-empty command', 'a folder of your working folder, or a command that starts a server')}`)
    if (!Array.isArray(v.pages) || !v.pages.length) return bad('pages must be a list with at least one page, such as [{"path": "/"}]')
    if (v.pages.length > LOOK_LIMITS.pages) bad(`at most ${LOOK_LIMITS.pages} pages, not ${v.pages.length}`)
    // Two names that differ only in capitals are one file on a Mac.
    const used = new Set<string>()
    const file = (name: string): string => {
      if (used.has(name.toLowerCase())) bad(`two pictures would be called ${name}.png: give each its own name`)
      used.add(name.toLowerCase())
      return `${name}.png`
    }
    let pictures = 0
    const pages = v.pages.map((p: unknown, i): LookPage => {
      const page = at = `page ${i + 1}: `
      if (!isObj(p)) return bad('must be an object such as {"path": "/"}')
      known(p, PAGE_KEYS)
      const path = p.path
      if (typeof path !== 'string' || !/^\/(?![/\\])[^\s\x00-\x1f\x7f]*$/.test(path) || path.length > 2000) return bad(`path must start with one / and hold no spaces, not ${show(path)}`)
      at = `page ${i + 1} (${path.slice(0, 80)}): `
      const inPage = at
      if (p.touch !== undefined && typeof p.touch !== 'boolean') bad('touch must be true or false')
      const touch = p.touch === true
      const size: PageSize = {
        width: p.width === undefined ? (touch ? 390 : 1280) : whole(p.width, 'width', ...LOOK_LIMITS.width),
        height: p.height === undefined ? (touch ? 844 : 800) : whole(p.height, 'height', ...LOOK_LIMITS.height),
        limit: p.limit === undefined ? LOOK_LIMITS.pageMs : whole(p.limit, 'limit (milliseconds)', 1000, LOOK_LIMITS.timeoutSec * 1000),
      }
      const storage = p.storage ?? {}
      if (!isObj(storage) || Object.values(storage).some(x => typeof x !== 'string')) return bad('storage must be an object of texts, such as {"theme": "dark"}')
      if (p.name !== undefined && (typeof p.name !== 'string' || !NAME_RE.test(p.name))) return bad(`name: ${NAME_RULE}, not ${show(p.name)}`)
      const name = p.name as string | undefined
      const own = name === undefined ? '' : file(name)
      if (p.steps !== undefined && !Array.isArray(p.steps)) return bad('steps must be a list')
      const list = (p.steps ?? []) as unknown[]
      if (list.length > LOOK_LIMITS.steps) bad(`at most ${LOOK_LIMITS.steps} steps, not ${list.length}`)
      let shots = 0
      // The same steps at two sizes: with a name of its own, a page's shots carry it.
      const shotFile = (s: unknown): string => {
        if (typeof s !== 'string' || !NAME_RE.test(s)) return bad(`shot: ${NAME_RULE}, not ${show(s)}`)
        shots++
        return file(name === undefined ? s : `${name}-${s}`)
      }
      const steps: LookStep[] = p.wait === undefined ? [] : [{ ...stepOf({ wait: p.wait }, size, shotFile), said: `wait ${show(p.wait)}` }]
      list.forEach((s, n) => {
        at = `${inPage}step ${n + 1}: `
        steps.push({ ...stepOf(s, size, shotFile), said: `step ${n + 1} ${show(s)}` })
      })
      at = page
      pictures += Math.max(1, shots)
      return { path, ...size, touch, storage: storage as Record<string, string>, file: own, steps }
    })
    at = ''
    // A page with no name of its own is called by its path, or by the next free name after it.
    for (const p of pages) if (!p.file) {
      const base = p.path.replace(/[?#].*$/, '').replace(/\.html?$/, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'home'
      let name = base
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}-${n}`
      p.file = file(name)
    }
    if (pictures > LOOK_LIMITS.pictures) bad(`at most ${LOOK_LIMITS.pictures} pictures in one check, not ${pictures}: look in two calls`)
    return { ok: true, look: { serve: v.serve as string, pages } }
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: `look: ${at}${e.message}. Nothing was run` }
    throw e
  }
}

/** One line for the log: what is looked at. */
export const lookWords = (l: LookAsk): string => `look at ${l.serve}: ${l.pages.map(p => p.path).join(' ')}`

/** What look-pages.ts is given: in a file beside itself, never on a command line. */
export interface LookFile { look: LookAsk; /** The copy of the job's folder, from there. */ work: string; /** How long it may take in all. */ ms: number }

const DIR = 'look'
const REQUEST = 'request.json'

/**
 * Put the program that opens the pages, and what to open, in the check's own folder, and return the line that starts it (from the
 * copy of the checkout beside it). Nothing of the job's is in that line. The program is a copy: where seeyourai is installed is
 * closed to the check, and stays closed.
 */
export async function placeLook(base: string, look: LookAsk, timeoutSec: number): Promise<string> {
  const dir = join(base, DIR)
  await mkdir(dir, { mode: 0o700 })
  const request: LookFile = { look, work: join('..', 'work'), ms: Math.max(1000, timeoutSec * 1000 - LOOK_LIMITS.spareMs) }
  await writeFile(join(dir, REQUEST), JSON.stringify(request), { flag: 'wx', mode: 0o600 })
  const binary = compiledBinary()
  await copyFile(binary ?? process.execPath, join(dir, 'program'), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
  if (binary) return `cd ../${DIR} && exec ./program internal look-pages ${REQUEST}`
  // From source: bun, and the one file (it imports nothing but bun's own modules).
  await copyFile(join(import.meta.dir, 'look-pages.ts'), join(dir, 'look-pages.ts'), constants.COPYFILE_EXCL)
  await writeFile(join(dir, 'run.ts'), `import { runLookPages } from './look-pages.ts'\nawait runLookPages('${REQUEST}')\n`, { flag: 'wx', mode: 0o600 })
  return `cd ../${DIR} && exec ./program --no-env-file --config=/dev/null run.ts`
}
