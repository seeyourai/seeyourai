// Markdown drawn as React elements by react-markdown (+ GFM tables, task lists, strikethrough):
// never HTML (no rehype-raw, so markup in the text is shown as text), links only to http, https
// and mailto addresses, opening in a new tab. The one renderer: a card's description and notes,
// release notes, and a bot's messages in the chat. Fenced code is the chat's CodeBlock (own Copy);
// `bot` makes a board card id in the text a link to its card.

import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock.tsx'
import { LinkedText } from './LinkedText.tsx'

const SAFE_URL = /^(?:https?:|mailto:)/i

/** The address when it is http, https or mailto; nothing otherwise (javascript:, data:, relative ones too). */
export function safeHref(url: string): string {
  const u = url.trim()
  return SAFE_URL.test(u) ? u : ''
}

/** Text runs get the chat's card-id links when the bot is known; everything else passes. */
function withCards(kids: ReactNode, bot: string | undefined): ReactNode {
  if (!bot) return kids
  return Children.map(kids, k => (typeof k === 'string' ? <LinkedText text={k} links bot={bot} /> : k))
}

function codeOf(pre: ReactNode): { code: string; lang?: string } | null {
  const only = Children.toArray(pre)[0]
  if (!isValidElement(only)) return null
  const p = only.props as { className?: string; children?: ReactNode }
  const code = Children.toArray(p.children).filter(c => typeof c === 'string').join('').replace(/\n$/, '')
  const lang = /language-([\w+.#-]+)/.exec(p.className ?? '')?.[1]
  return { code, ...(lang ? { lang } : {}) }
}

function components(bot: string | undefined): Components {
  const text = (Tag: 'p' | 'li' | 'td' | 'th' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'blockquote') =>
    function Block({ node: _n, children, ...rest }: ComponentProps<typeof Tag> & { node?: unknown }) {
      const T = Tag as 'p'
      return <T {...(rest as object)}>{withCards(children, bot)}</T>
    }
  return {
    a: ({ node: _n, href, children }) => href
      ? <a className="chat-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      : <>{children}</>,
    p: text('p'), li: text('li'), td: text('td'), th: text('th'), blockquote: text('blockquote'),
    h1: text('h1'), h2: text('h2'), h3: text('h3'), h4: text('h4'), h5: text('h5'), h6: text('h6'),
    pre: ({ node: _n, children }) => {
      const c = codeOf(children)
      return c ? <CodeBlock code={c.code} copy={c.code} lang={c.lang} /> : <pre>{children}</pre>
    },
    code: ({ node: _n, children }) => <code className="chat-inline-code">{children}</code>,
    // A wide table scrolls inside its own box; it never widens the page or the bubble.
    table: ({ node: _n, children }) => <div className="md-table"><table>{children}</table></div>,
    input: ({ node: _n, checked }) => <span className="md-box" aria-label={checked ? 'done' : 'not done'}>{checked ? '☑' : '☐'}</span>,
  }
}

/** `text` as Markdown. Nothing when it is empty. `compact`: the chat bubble's tighter spacing. */
export function Markdown({ text, className, bot, compact }: { text: string; className?: string; bot?: string; compact?: boolean }) {
  if (!text.trim()) return null
  return (
    <div className={`md${compact ? ' md-chat' : ''}${className ? ` ${className}` : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={safeHref} components={components(bot)}>{text}</ReactMarkdown>
    </div>
  )
}
