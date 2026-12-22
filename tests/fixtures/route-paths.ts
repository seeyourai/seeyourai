// Every path the program answers or asks for, read from the source: the routes are a chain of `if (url.pathname === …)`, so there
// is no table to walk. Each string and regular expression in src that starts with /api, /ws or /mcp is one or more sample paths,
// with `*` where a name or an id goes. A path put together at run time from smaller pieces is not seen.

import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..', '..', 'src')
/** Rules about paths, not routes: who may ask what, https only, how long a call is held. A path only they name is answered by nobody. */
const RULES = new Set(['access/scope-policy.ts', 'access/member-policy.ts', 'access/host-credential.ts', 'access/https-only.ts', 'lib/core/hold-timeout.ts'])
const STARTS = /^\/(?:api|ws|mcp)(?:\/|$)/

/** The paths a regular expression's source matches: each choice spelled out, `*` for a part that varies. */
export function pathsOf(source: string): string[] {
  // A class or a dot, with how often: a part that varies. Then only groups, `|` and `?` are left.
  const s = source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').replace(/\\([.-])/g, '$1').replace(/(?:\[\^?[^\]]+\]|\.)(?:\{[\d,]+\}|[+*]\??)/g, '*')
  let at = 0
  const choices = (): string[] => {
    const all: string[] = []
    let now = ['']
    for (; at < s.length && s[at] !== ')'; ) {
      const c = s[at++]!
      if (c === '|') { all.push(...now); now = ['']; continue }
      if (c === '$') continue
      let part = [c]
      if (c === '(') {
        if (s.startsWith('?:', at)) at += 2
        part = choices()
        at++
      }
      if (s[at] === '?') { at++; part = ['', ...part] }
      now = now.flatMap(a => part.map(b => a + b))
    }
    return [...all, ...now]
  }
  return choices()
}

/** The sample paths in one file's text. */
export function pathsIn(file: string, text: string): string[] {
  const out: string[] = []
  const add = (paths: string[]) => { for (const p of paths) if (STARTS.test(p)) out.push(p.split('?')[0]!.replace(/\/$/, '/*')) }
  const see = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text.startsWith('^/') ? pathsOf(n.text) : [n.text])
    else if (ts.isRegularExpressionLiteral(n)) { if (/^\/\^\\\/(?:\(\?:|\()?(?:api|ws|mcp)/.test(n.text)) add(pathsOf(n.text.slice(1, n.text.lastIndexOf('/')))) }
    // A pattern with a name worked out elsewhere: `^/api/bot/${NAME}/x$`.
    else if (ts.isTemplateExpression(n) && n.head.text.startsWith('^/')) add(pathsOf(n.head.text + n.templateSpans.map(t => `.+${t.literal.text}`).join('')))
    n.forEachChild(see)
  }
  see(ts.createSourceFile(file, text, ts.ScriptTarget.Latest))
  return out
}

/** Every sample path in src (the dashboard's own pages left out: they only ask, and RULES), with the files that name it. */
export function routePaths(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const f of new Glob('**/*.ts').scanSync(SRC)) {
    if (f.startsWith('ui/') || RULES.has(f) || f.endsWith('.test.ts')) continue
    for (const p of pathsIn(f, readFileSync(join(SRC, f), 'utf8'))) if (!found.get(p)?.includes(f)) found.set(p, [...(found.get(p) ?? []), f])
  }
  return found
}
