// Markdown drawn as React elements (markdown.ts reads it): never HTML, links only to http, https
// and mailto addresses, and they open in a new tab. Used for a card's description and notes.

import type { ReactNode } from 'react'
import { parseMarkdown, type Block, type Inline } from '../markdown.ts'

function Inlines({ kids }: { kids: Inline[] }): ReactNode {
  return kids.map((k, i) => {
    switch (k.t) {
      case 'text': return k.text
      case 'code': return <code key={i} className="md-code">{k.text}</code>
      case 'strong': return <strong key={i}><Inlines kids={k.kids} /></strong>
      case 'em': return <em key={i}><Inlines kids={k.kids} /></em>
      case 'link': return <a key={i} className="chat-link" href={k.href} target="_blank" rel="noopener noreferrer"><Inlines kids={k.kids} /></a>
    }
  })
}

function BlockView({ b }: { b: Block }) {
  switch (b.t) {
    case 'heading': {
      const H = (['h3', 'h3', 'h4', 'h5'] as const)[b.level - 1]!
      return <H className="md-h"><Inlines kids={b.kids} /></H>
    }
    case 'p': return <p className="md-p"><Inlines kids={b.kids} /></p>
    case 'quote': return <blockquote className="md-quote"><Inlines kids={b.kids} /></blockquote>
    case 'hr': return <hr className="md-hr" />
    case 'code': return <pre className="md-pre" data-lang={b.lang}><code>{b.text}</code></pre>
    case 'list': {
      const List = b.ordered ? 'ol' : 'ul'
      return (
        <List className="md-list">
          {b.items.map((it, i) => (
            <li key={i} className={it.checked === undefined ? undefined : 'md-task'}>
              {it.checked !== undefined && <span className="md-box" aria-label={it.checked ? 'done' : 'not done'}>{it.checked ? '☑' : '☐'}</span>}
              <Inlines kids={it.kids} />
            </li>
          ))}
        </List>
      )
    }
  }
}

/** `text` as Markdown. Nothing when it is empty. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseMarkdown(text)
  if (!blocks.length) return null
  return <div className={`md${className ? ` ${className}` : ''}`}>{blocks.map((b, i) => <BlockView key={i} b={b} />)}</div>
}
