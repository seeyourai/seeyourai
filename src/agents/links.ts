// Per-bot links: what a bot is serving, declared in `links.json` in its own folder.
//
//   [ { "label": "dev server", "url": "http://100.x.y.z:5173" } ]
//   { "links": [ { "label": "…", "url": "…", "note": "…", "group": "…" } ] }
//
// A bot knows its PORT, not the address someone reaches it at, so `port` (+ `path`) may
// stand in for `url`:
//
//   { "label": "demo app", "port": 5173, "path": "/app/demo" }
//   "5173"  ·  ":5173"  ·  ":5173/app/demo"
//
// Those resolve to this computer's tailnet name and are marked `hostRelative`, so the dashboard
// shows them on whatever hostname the viewer used. They are probed over loopback.
//
// Optional preview:
//   "image":  an http(s) URL, or a path inside the bot's OWN folder, served through
//             /api/bot-asset with the file browser's containment and denylist.
//   "embed":  true to iframe `url`, or another http(s) URL to frame.
//   "height": pixel height of that iframe (clamped), default 320.
//
// A malformed file or entry comes back in `problems[]` and is shown: rendered silently
// empty, the bot would believe it published a link.
//
// Probing only fetches http/https URLs from a bot's own file, never one from the request,
// and is opt-in, short and cached, so a hung host can't hang the fleet page.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { publicHostName } from '../lib/system/system-info.ts'

/** File a bot writes, relative to its own folder. */
export const LINKS_FILE = 'links.json'

const MAX_LINKS = 50
const MAX_LABEL = 80
const MAX_NOTE = 200
const MAX_FILE_BYTES = 64 * 1024
const PROBE_TIMEOUT_MS = 2_000
const PROBE_TTL_MS = 20_000

export interface BotLink {
  label: string
  url: string
  note: string | null
  group: string | null
  /** Ready-to-use <img src>: either the bot's http(s) URL, or a /api/bot-asset
   *  URL pointing back at a file inside the bot's own folder. */
  image: string | null
  /** Ready-to-use <iframe src>, when the bot asked for an embed. */
  embed: string | null
  /** The embed target REFUSES to be framed (X-Frame-Options, or CSP frame-ancestors). A
   *  browser gives the page no way to detect that, so it is checked here. */
  embedBlocked: string | null
  /** Iframe height in px (clamped). Meaningless without `embed`. */
  height: number | null
  /** This came from the port shorthand: `url` is this computer's best-known name,
   *  but the viewer's own hostname is a better one — see the header note. */
  hostRelative: boolean
  /** What reachability was actually checked against (loopback for local ports).
   *  Exposed so a red dot can always be explained rather than just asserted. */
  probeUrl: string
  /** Reachability, when probed. `null` = not checked (never render as broken). */
  ok: boolean | null
  status: number | null
  /** Why the probe failed, when it did — e.g. 'timeout', 'ECONNREFUSED'. */
  detail: string | null
}

export interface BotLinks {
  bot: string
  path: string
  /** False when the bot has no links.json at all — the normal, quiet case. */
  present: boolean
  links: BotLink[]
  /** Malformed file, or entries that were rejected. Surfaced, never swallowed. */
  problems: string[]
}

/** A URL we are willing to show AND to fetch. Everything else is a problem. */
function validUrl(raw: unknown): { url: string } | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'missing "url"' }
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return { error: `not a URL: ${JSON.stringify(raw)}` }
  }
  // javascript:/data:/file: in a dashboard-rendered anchor is a scripting or
  // local-file-read primitive handed to whoever opens the page. http(s) only.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: `unsupported scheme ${parsed.protocol.replace(':', '')} in ${raw} (http/https only)` }
  }
  return { url: parsed.toString() }
}

const isPort = (n: unknown): n is number => Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= 65535

/** Normalise a path fragment to something safe to concatenate onto an origin. */
function urlPath(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!v) return ''
  return v.startsWith('/') ? v : `/${v}`
}

/** The display URL, the URL to probe, and whether the browser should substitute its own
 *  hostname. */
function resolveTarget(
  rec: Record<string, unknown>,
  host: string,
): { url: string; probeUrl: string; hostRelative: boolean } | { error: string } {
  // Explicit port field wins — it is the unambiguous form.
  if (rec.port != null) {
    if (!isPort(rec.port)) return { error: `"port" must be 1–65535, got ${JSON.stringify(rec.port)}` }
    const port = Number(rec.port)
    const path = urlPath(rec.path)
    const scheme = rec.https === true || rec.scheme === 'https' ? 'https' : 'http'
    return {
      url: `${scheme}://${host}:${port}${path}`,
      probeUrl: `${scheme}://127.0.0.1:${port}${path}`,
      hostRelative: true,
    }
  }
  const raw = typeof rec.url === 'string' ? rec.url.trim() : ''
  // String shorthands: "5173", ":5173", ":5173/app/demo".
  const short = /^:?(\d{1,5})(\/.*)?$/.exec(raw)
  if (short && isPort(short[1])) {
    const port = Number(short[1])
    const path = short[2] ?? ''
    return {
      url: `http://${host}:${port}${path}`,
      probeUrl: `http://127.0.0.1:${port}${path}`,
      hostRelative: true,
    }
  }
  const u = validUrl(rec.url)
  if ('error' in u) return u
  return { url: u.url, probeUrl: u.url, hostRelative: false }
}

/** An http(s) URL, or a path in the bot's folder turned into a /api/bot-asset URL: the
 *  browser never sees where the bot lives, and reads go through botfiles.ts's checks. */
function imageSrc(raw: unknown, bot: string): { src: string } | { error: string } | null {
  if (raw == null) return null
  if (typeof raw !== 'string' || !raw.trim()) return { error: '"image" must be a URL or a path inside the agent folder' }
  const v = raw.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//')) {
    const u = validUrl(v)
    return 'error' in u ? { error: `image: ${u.error}` } : { src: u.url }
  }
  // Relative path. The server re-validates; this only rejects the shapes that
  // are obviously not a path inside the bot's folder.
  const rel = v.replace(/^\.?\//, '')
  if (!rel || rel.startsWith('/') || rel.split(/[\\/]/).includes('..')) {
    return { error: `image: ${v} is not a path inside the agent folder` }
  }
  return { src: `/api/bot-asset?bot=${encodeURIComponent(bot)}&path=${encodeURIComponent(rel)}` }
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().replace(/\s+/g, ' ')
  if (!s) return null
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

export interface ParseOpts {
  /** Bot name — only used to address its own images back through /api/bot-asset. */
  bot: string
  /** Host to expand the port shorthand against. See publicHostName(). */
  host?: string
}

/** Parse the raw JSON text of a links file. Exported for tests. */
export function parseLinks(text: string, opts: ParseOpts): { links: BotLink[]; problems: string[] } {
  const { bot, host = 'localhost' } = opts
  const problems: string[] = []
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (err) {
    return { links: [], problems: [`${LINKS_FILE} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`] }
  }
  const raw = Array.isArray(doc)
    ? doc
    : doc && typeof doc === 'object' && Array.isArray((doc as { links?: unknown }).links)
      ? (doc as { links: unknown[] }).links
      : null
  if (!raw) {
    return { links: [], problems: [`${LINKS_FILE} must be an array of links, or an object with a "links" array`] }
  }

  const links: BotLink[] = []
  const seen = new Set<string>()
  for (const [i, entry] of raw.entries()) {
    if (links.length >= MAX_LINKS) {
      problems.push(`only the first ${MAX_LINKS} links are shown (${raw.length} declared)`)
      break
    }
    // A bare string is a URL with no label — accept it, it's what someone
    // writes in a hurry, and the URL is its own label.
    const obj = typeof entry === 'string' ? { url: entry } : entry
    if (!obj || typeof obj !== 'object') {
      problems.push(`link ${i + 1}: expected an object or a URL string`)
      continue
    }
    const rec = obj as Record<string, unknown>
    const target = resolveTarget(rec, host)
    if ('error' in target) {
      problems.push(`link ${i + 1}: ${target.error}`)
      continue
    }
    if (seen.has(target.url)) {
      problems.push(`link ${i + 1}: duplicate url ${target.url}`)
      continue
    }
    seen.add(target.url)

    // A bad preview field costs the preview, never the link.
    let image: string | null = null
    const img = imageSrc(rec.image ?? rec.thumbnail, bot)
    if (img && 'error' in img) problems.push(`link ${i + 1}: ${img.error}`)
    else if (img) image = img.src

    let embed: string | null = null
    if (rec.embed === true) embed = target.url
    else if (typeof rec.embed === 'string' && rec.embed.trim()) {
      const e = resolveTarget({ url: rec.embed }, host)
      if ('error' in e) problems.push(`link ${i + 1}: embed: ${e.error}`)
      else embed = e.url
    } else if (rec.embed != null && rec.embed !== false) {
      problems.push(`link ${i + 1}: "embed" must be true or a URL`)
    }

    const rawHeight = Number(rec.height)
    const height = embed
      ? (Number.isFinite(rawHeight) && rawHeight > 0 ? Math.min(900, Math.max(120, Math.round(rawHeight))) : 320)
      : null

    links.push({
      label: str(rec.label ?? rec.name ?? rec.title, MAX_LABEL) ?? target.url,
      url: target.url,
      note: str(rec.note ?? rec.description, MAX_NOTE),
      group: str(rec.group ?? rec.section, MAX_LABEL),
      image,
      embed,
      embedBlocked: null,
      height,
      hostRelative: target.hostRelative,
      probeUrl: target.probeUrl,
      ok: null,
      status: null,
      detail: null,
    })
  }
  return { links, problems }
}

/** Never throws for no file or bad JSON: a bot with a broken links file still has a page. */
async function readBotLinks(bot: string, botDir: string, host?: string): Promise<BotLinks> {
  const path = join(botDir, LINKS_FILE)
  const file = Bun.file(path)
  if (!(await file.exists())) return { bot, path, present: false, links: [], problems: [] }
  if (file.size > MAX_FILE_BYTES) {
    return { bot, path, present: true, links: [], problems: [`${LINKS_FILE} is too large (${file.size} bytes, max ${MAX_FILE_BYTES})`] }
  }
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    return { bot, path, present: true, links: [], problems: [`could not read ${LINKS_FILE}: ${err instanceof Error ? err.message : String(err)}`] }
  }
  const { links, problems } = parseLinks(text, { bot, host: host ?? (await publicHostName()) })
  return { bot, path, present: true, links, problems }
}

// Probe results, keyed by URL. Shared across bots on purpose: two bots pointing
// at the same dev server should cost one request, not two.
interface Probe {
  ok: boolean; status: number | null; detail: string | null
  /** Refusal that applies to any embedder, including this dashboard. */
  frameBlocked: string | null
  /** Refusal as seen from a page on the SAME origin (SAMEORIGIN / 'self' allow it). */
  frameBlockedSameOrigin: string | null
}
const probeCache = new Map<string, { at: number } & Probe>()

/** Why this response could never appear in an iframe, or null. Only unambiguous refusals: a
 *  `frame-ancestors` allowlist might include this dashboard. With `sameOrigin` (the target is
 *  served by the embedding dashboard itself) SAMEORIGIN and 'self' are allowed, since that is
 *  what the dashboard's own pages send. */
export function framingRefusal(headers: Headers, sameOrigin = false): string | null {
  const xfo = headers.get('x-frame-options')?.trim().toLowerCase()
  if (xfo === 'deny' || (xfo === 'sameorigin' && !sameOrigin)) return `X-Frame-Options: ${xfo}`
  const csp = headers.get('content-security-policy') ?? ''
  const fa = /frame-ancestors\s+([^;]*)/i.exec(csp)?.[1]?.trim().toLowerCase()
  if (fa === "'none'") return "CSP frame-ancestors 'none'"
  if (fa === "'self'" && !sameOrigin) return "CSP frame-ancestors 'self'"
  return null
}

/** Is this URL served by the dashboard itself: a loopback or this computer's name, on its port? */
export function isOwnOrigin(rawUrl: string, ownPort: number | undefined, host?: string): boolean {
  if (!ownPort) return false
  let u: URL
  try { u = new URL(rawUrl) } catch { return false }
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
  if (port !== ownPort) return false
  const h = u.hostname.toLowerCase()
  return LOOPBACK.has(h) || LOOPBACK.has(`[${h}]`) || (!!host && h === host.toLowerCase())
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

async function probeOne(url: string): Promise<Probe> {
  const hit = probeCache.get(url)
  if (hit && Date.now() - hit.at < PROBE_TTL_MS) {
    return { ok: hit.ok, status: hit.status, detail: hit.detail, frameBlocked: hit.frameBlocked, frameBlockedSameOrigin: hit.frameBlockedSameOrigin }
  }
  let result: Probe
  try {
    // A self-signed cert on LOOPBACK is this machine's own dev server. On a remote host it
    // is real news.
    const loopbackTls = url.startsWith('https:') && LOOPBACK.has(new URL(url).hostname)
    // Plenty of dev servers 404/405 a HEAD: any HTTP response means something is listening.
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      ...(loopbackTls ? { tls: { rejectUnauthorized: false } } : {}),
    })
    result = { ok: true, status: res.status, detail: null, frameBlocked: framingRefusal(res.headers), frameBlockedSameOrigin: framingRefusal(res.headers, true) }
  } catch (err) {
    const msg = err instanceof Error ? (err.name === 'TimeoutError' ? 'timeout' : err.message) : String(err)
    result = { ok: false, status: null, detail: msg.slice(0, 120), frameBlocked: null, frameBlockedSameOrigin: null }
  }
  probeCache.set(url, { at: Date.now(), ...result })
  return result
}

/** Fill in reachability for a set of links, bounded in both time and fan-out. */
async function probeLinks(links: BotLink[], own: { port?: number; host?: string } = {}, concurrency = 6): Promise<void> {
  const queue = [...links]
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (;;) {
      const link = queue.shift()
      if (!link) return
      const r = await probeOne(link.probeUrl)
      link.ok = r.ok
      link.status = r.status
      link.detail = r.detail
      // The embed is usually the same URL; when it is not, its own headers are
      // the ones that decide whether a frame can render it.
      if (link.embed) {
        const e = link.embed === link.probeUrl ? r : await probeOne(link.embed)
        link.embedBlocked = isOwnOrigin(link.embed, own.port, own.host) ? e.frameBlockedSameOrigin : e.frameBlocked
      }
    }
  })
  await Promise.all(workers)
}

/** Read (and optionally probe) links for many bots at once. */
export async function gatherLinks(
  bots: { name: string; dir: string }[],
  opts: { probe?: boolean; ownPort?: number } = {},
): Promise<BotLinks[]> {
  const host = await publicHostName()
  const all = await Promise.all(bots.map(b => readBotLinks(b.name, b.dir, host)))
  if (opts.probe) await probeLinks(all.flatMap(b => b.links), { port: opts.ownPort, host })
  return all
}
