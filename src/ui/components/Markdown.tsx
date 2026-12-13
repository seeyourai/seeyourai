// Markdown drawn as React elements by react-markdown (+ GFM tables, task lists, strikethrough):
// never HTML (no rehype-raw, so markup in the text is shown as text), links only to http, https
// and mailto addresses, opening in a new tab. The one renderer: a card's description and notes,
// release notes, and a bot's messages in the chat. Fenced code is the chat's CodeBlock (own Copy);
// `bot` makes a board card id in the text a link to its card.

import { Children, createContext, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock.tsx'
import { LinkedText } from './LinkedText.tsx'

const SAFE_URL = /^(?:https?:|mailto:)/i
const HTTPS_URL = /^https:/i

/** The address when it is http, https or mailto; nothing otherwise (javascript:, data:, relative ones too). */
export function safeHref(url: string): string {
  const u = url.trim()
  return SAFE_URL.test(u) ? u : ''
}

/** The address when it is https; nothing otherwise (the canvas's stricter rule). */
export function httpsHref(url: string): string {
  const u = url.trim()
  return HTTPS_URL.test(u) ? u : ''
}

/** One of this dashboard's own stored attachments (a picture the agent sent): the only picture address that is not https. */
const OWN_PICTURE = /^\/api\/chat\/([A-Za-z0-9._@-]+)\/attachments\/([A-Za-z0-9._@-]+)$/

/** An own attachment address: plain names only (no %, no `.` or `..` segment), and when `bot` is given, that bot's own chat. */
export function isOwnPicture(url: string, bot?: string): boolean {
  const m = OWN_PICTURE.exec(url)
  if (!m || m[1] === '.' || m[1] === '..' || m[2] === '.' || m[2] === '..') return false
  return bot === undefined || m[1] === bot
}

/**
 * What a Markdown may do with an address: a link is http, https or mailto (https only when `httpsOnly`);
 * a picture is https or one of this dashboard's own attachments, never http.
 */
export function urlFor(httpsOnly: boolean | undefined, ownBot?: string) {
  return (url: string, key?: string): string => {
    if (key === 'src') return isOwnPicture(url.trim(), ownBot) ? url.trim() : httpsHref(url)
    return httpsOnly ? httpsHref(url) : safeHref(url)
  }
}

/** The host of an https address, for a label; '' when it will not parse. */
const hostOf = (src: string): string => { try { return new URL(src).host } catch { return '' } }

/** True inside a link: a picture there cannot be a button (a button in an <a> is invalid HTML). */
const InLink = createContext(false)

/** Pictures already tapped to load, kept by the Markdown so they stay loaded when its text changes (Show more / less). */
const Loaded = createContext<{ has: (src: string) => boolean; add: (src: string) => void }>({ has: () => false, add: () => {} })

/** A picture from a document. Another site's picture is a request to that site: with `tap` it waits to be tapped (so opening a file is not a read receipt), with `off` it is never loaded. */
function Picture({ src, alt, remote }: { src: string; alt: string; remote: 'load' | 'tap' | 'off' }) {
  const loaded = useContext(Loaded)
  const inLink = useContext(InLink)
  const go = loaded.has(src)
  const own = src.startsWith('/')
  if (own || remote === 'load' || go) return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" />
  const host = hostOf(src)
  if (remote === 'off') return <span className="md-image-off">{alt || `Image from ${host}`}</span>
  const label = `Image from ${host || 'another site'} · tap to load`
  // Inside a link a tap follows the link; the picture there is only a label.
  if (inLink) return <span className="md-image-tap">{label}</span>
  return <button type="button" className="md-image-tap max-w-full wrap-anywhere" onClick={e => { e.stopPropagation(); loaded.add(src) }}>{label}</button>
}

/** Text runs get the chat's card-id links when the bot is known; everything else passes. */
function withCards(kids: ReactNode, bot: string | undefined): ReactNode {
  // Bare host names (example.com) link here too; with no bot the text runs still pass through for that alone.
  return Children.map(kids, k => (typeof k === 'string' ? <LinkedText text={k} links bot={bot} bare /> : k))
}

function codeOf(pre: ReactNode): { code: string; lang?: string } | null {
  const only = Children.toArray(pre)[0]
  if (!isValidElement(only)) return null
  const p = only.props as { className?: string; children?: ReactNode }
  const code = Children.toArray(p.children).filter(c => typeof c === 'string').join('').replace(/\n$/, '')
  const lang = /language-([\w+.#-]+)/.exec(p.className ?? '')?.[1]
  return { code, ...(lang ? { lang } : {}) }
}

function components(bot: string | undefined, remote: 'load' | 'tap' | 'off'): Components {
  const text = (Tag: 'p' | 'li' | 'td' | 'th' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'blockquote') =>
    function Block({ node: _n, children, ...rest }: ComponentProps<typeof Tag> & { node?: unknown }) {
      const T = Tag as 'p'
      return <T {...(rest as object)}>{withCards(children, bot)}</T>
    }
  return {
    a: ({ node: _n, href, children }) => href
      ? <a className="chat-link" href={href} target="_blank" rel="noopener noreferrer"><InLink.Provider value>{children}</InLink.Provider></a>
      : <>{children}</>,
    p: text('p'), li: text('li'), td: text('td'), th: text('th'), blockquote: text('blockquote'),
    h1: text('h1'), h2: text('h2'), h3: text('h3'), h4: text('h4'), h5: text('h5'), h6: text('h6'),
    pre: ({ node: _n, children }) => {
      const c = codeOf(children)
      return c ? <CodeBlock code={c.code} copy={c.code} lang={c.lang} /> : <pre className="overflow-x-auto whitespace-pre">{children}</pre>
    },
    img: ({ node: _n, src, alt }) => (typeof src === 'string' && src ? <Picture src={src} alt={alt ?? ''} remote={remote} /> : <>{alt ?? ''}</>),
    code: ({ node: _n, children }) => <code className="chat-inline-code">{children}</code>,
    // A wide table scrolls inside its own box; it never widens the page or the bubble.
    table: ({ node: _n, children }) => <div className="md-table min-w-0 max-w-full overflow-x-auto"><table>{children}</table></div>,
    input: ({ node: _n, checked }) => <span className="md-box" aria-label={checked ? 'done' : 'not done'}>{checked ? '☑' : '☐'}</span>,
  }
}

const componentCache = new Map<string, Components>()
/** One `components` map per bot + remote-image mode, kept for good. A fresh map each render gives ReactMarkdown new component types, so React remounts every paragraph and link on each re-render (a thread poll, a tick) and a text selection in a bubble vanishes. */
export function stableComponents(bot: string | undefined, remote: 'load' | 'tap' | 'off'): Components {
  const key = `${remote}\0${bot ?? ''}`
  let c = componentCache.get(key)
  if (!c) { c = components(bot, remote); componentCache.set(key, c) }
  return c
}

/** `text` as Markdown. Nothing when it is empty. `compact`: the chat bubble's tighter spacing. `httpsOnly`: links must be https (the canvas). `ownBot`: the bot whose chat this is (its own attachments only; `bot` counts too). `remoteImages`: another site's pictures wait for a tap ('tap') or are never loaded ('off'); left out they load (https only, no referrer). */
export function Markdown({ text, className, bot, compact, httpsOnly, remoteImages, ownBot }: { text: string; className?: string; bot?: string; ownBot?: string; compact?: boolean; httpsOnly?: boolean; remoteImages?: 'off' | 'tap' }) {
  const [tapped, setTapped] = useState<ReadonlySet<string>>(new Set())
  if (!text.trim()) return null
  const loaded = { has: (src: string) => tapped.has(src), add: (src: string) => setTapped(t => new Set(t).add(src)) }
  return (
    <Loaded.Provider value={loaded}><div className={`md min-w-0 max-w-full wrap-anywhere${compact ? ' md-chat' : ''}${className ? ` ${className}` : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={urlFor(httpsOnly, ownBot ?? bot)} components={stableComponents(bot, remoteImages ?? 'load')}>{text}</ReactMarkdown>
    </div></Loaded.Provider>
  )
}
