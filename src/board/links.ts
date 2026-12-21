// Links on a board card: which addresses are allowed and what to call them. No file and no DOM in
// it, so the files (board.ts), the CLI, the daemon and the page share the one rule.
//
// Stored in Backlog.md's own `references` list as plain URLs. A label, when the person gave one,
// is kept in a second key (`link_labels`, one `<url> <label>` line each) that Backlog.md does not
// know and so leaves alone; nothing else in `references` (task ids, paths) is touched.

import type { BoardLink } from '../lib/core/board-model.ts'

export const MAX_LINKS = 20
export const MAX_URL = 2000
export const MAX_LABEL = 80

/** The address as it is stored, or null when it is not an http(s) URL of a sane size (so no `javascript:`, `file:`, `data:`...). */
export function normalizeLinkUrl(input: unknown): string | null {
  const s = String(input ?? '').trim()
  if (!s || s.length > MAX_URL || /[\s<>"'`\\]/.test(s)) return null
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!u.hostname || u.username || u.password) return null
  return u.href
}

/** A label as stored: one line, capped. */
export const cleanLabel = (input: unknown): string => String(input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL)

export interface LinkWords {
  /** What the link is called: "Pull request #92", the person's label, or the host and a short path. */
  title: string
  /** The quiet second line: `owner/repo` for GitHub, else the host. */
  sub: string
  /** A small mark for the kind. */
  kind: 'pull' | 'issue' | 'commit' | 'web'
}

/** What to call a link: GitHub pull requests, issues and commits by their number; else the label; else the host and path. */
export function linkWords(link: BoardLink): LinkWords {
  let u: URL | null = null
  try { u = new URL(link.url) } catch { /* shown as the raw text below */ }
  const host = (u?.hostname ?? link.url).replace(/^www\./, '')
  if (u && /^(www\.)?github\.com$/i.test(u.hostname)) {
    const m = /^\/([\w.-]+)\/([\w.-]+)\/(pull|issues|commit)\/([\w]+)\/?$/.exec(u.pathname)
    if (m) {
      const repo = `${m[1]}/${m[2]}`
      const kind = m[3] === 'pull' ? 'pull' : m[3] === 'issues' ? 'issue' : 'commit'
      const base = kind === 'pull' ? `Pull request #${m[4]}` : kind === 'issue' ? `Issue #${m[4]}` : `Commit ${m[4]!.slice(0, 7)}`
      return { title: link.label || base, sub: link.label ? `${repo} · ${base}` : repo, kind }
    }
  }
  if (link.label) return { title: link.label, sub: host, kind: 'web' }
  const path = (u?.pathname ?? '').replace(/\/$/, '')
  const short = path.length > 32 ? `${path.slice(0, 31)}…` : path
  return { title: `${host}${short}`, sub: host, kind: 'web' }
}

/** The links of a card from its `references` and `link_labels` lists: only the valid http(s) ones, first of a repeat, capped. */
export function linksFrom(references: string[], labels: string[]): BoardLink[] {
  const named = new Map<string, string>()
  for (const l of labels) {
    const at = l.indexOf(' ')
    if (at > 0) named.set(l.slice(0, at), l.slice(at + 1).trim())
  }
  const out: BoardLink[] = []
  for (const r of references) {
    const url = normalizeLinkUrl(r)
    if (!url || out.some(l => l.url === url)) continue
    const label = cleanLabel(named.get(r) ?? named.get(url))
    out.push(label ? { url, label } : { url })
    if (out.length >= MAX_LINKS) break
  }
  return out
}
