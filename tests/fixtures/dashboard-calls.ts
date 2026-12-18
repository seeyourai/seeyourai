// Every daemon route the dashboard's own code calls (src/ui), with its method, read out of the source. Used by
// tests/dashboard-route-rules.test.ts so a screen that calls a route with no access rule (lib/access/scope-policy) fails
// a test instead of showing "this device's access scope does not allow this" on a phone.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export interface DashboardCall { method: string; path: string; file: string }

const UI = join(import.meta.dir, '..', '..', 'src', 'ui')

/** The calls whose method is fixed by the helper's name. The rest (request, fetch, ...) read `method:` from their arguments. */
const FIXED: Record<string, string> = { getJSON: 'GET', readOnce: 'GET', fetchPicture: 'GET', reconnectAfterSignIn: 'GET', postJSON: 'POST', postJson: 'POST' }
const CALLS = ['getJSON', 'readOnce', 'fetchPicture', 'reconnectAfterSignIn', 'postJSON', 'postJson', 'requestJSON', 'request', 'send', 'fetch']
const CALL_RE = new RegExp(`\\b(${CALLS.join('|')})\\b`, 'g')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []
  })
}

/** Skip a balanced run that opens at `i` (`open` at text[i]); returns the index after its close, or -1. Strings are skipped whole. */
function skipBalanced(t: string, i: number, open: string, close: string): number {
  let depth = 0
  for (let j = i; j < t.length; j++) {
    const c = t[j]!
    if (c === "'" || c === '"' || c === '`') { const e = readLiteral(t, j); if (!e) return -1; j = e.end - 1; continue }
    if (c === open) depth++
    else if (c === close && --depth === 0) return j + 1
  }
  return -1
}

/** A string or template literal at `i`, with each `${...}` replaced by `\0`. */
function readLiteral(t: string, i: number): { text: string; end: number } | null {
  const q = t[i]!
  let out = ''
  for (let j = i + 1; j < t.length; j++) {
    const c = t[j]!
    if (c === '\\') { out += t[j + 1] ?? ''; j++; continue }
    if (c === q) return { text: out, end: j + 1 }
    if (q === '`' && c === '$' && t[j + 1] === '{') {
      const e = skipBalanced(t, j + 1, '{', '}')
      if (e < 0) return null
      out += '\0'
      j = e - 1
      continue
    }
    out += c
  }
  return null
}

/** An example of a path with `\0` holes: a hole that is a whole segment gets a name the routes accept; one inside a segment (a query) goes. */
export function examplePath(raw: string): string {
  const path = raw.split('?')[0]!
  return path.replace(/\/\0(?=\/|$)/g, (_m, at: number) => {
    const before = path.slice(0, at)
    if (/\/api\/instances$/.test(before)) return '/i-0123abcd'
    if (/\/api\/brain-changes$/.test(before)) return '/c-0123abcd'
    if (/\/api\/people$/.test(before)) return '/per_' + 'a'.repeat(26)
    return '/helperbot'
  }).replace(/\0/g, '')
}

/** Every call the dashboard makes to /api/ or /ws/, one per method and example path. */
export function dashboardCalls(): DashboardCall[] {
  const seen = new Map<string, DashboardCall>()
  for (const f of files(UI)) {
    const t = readFileSync(f, 'utf8')
    for (const m of t.matchAll(CALL_RE)) {
      let i = m.index! + m[0].length
      if (t[i] === '<') { i = skipBalanced(t, i, '<', '>'); if (i < 0) continue }
      if (t[i] !== '(') continue
      const argsEnd = skipBalanced(t, i, '(', ')')
      if (argsEnd < 0) continue
      let j = i + 1
      while (/\s/.test(t[j]!)) j++
      // The path, or each side of `cond ? 'a' : 'b'` when the first argument is a choice between two paths.
      const lits: string[] = []
      for (let k = j; k < argsEnd; k++) {
        const c = t[k]!
        if (c === ',' && lits.length) break
        if (c === "'" || c === '"' || c === '`') { const l = readLiteral(t, k); if (!l) break; lits.push(l.text); k = l.end - 1; continue }
        if (c === '(' || c === '{') { const e = skipBalanced(t, k, c, c === '(' ? ')' : '}'); if (e < 0) break; k = e - 1; continue }
        if (c === ',') break
      }
      const name = m[1]!
      const args = t.slice(i, argsEnd)
      const method = FIXED[name] ?? /method:\s*'([A-Z]+)'/.exec(args)?.[1] ?? 'GET'
      for (const raw of lits) {
        if (!/^\/(?:api|ws)\//.test(raw)) continue
        const path = examplePath(raw)
        const key = `${method} ${path}`
        if (!seen.has(key)) seen.set(key, { method, path, file: relative(UI, f) })
      }
    }
  }
  return [...seen.values()].sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method))
}
