// A code block in a message: monospace, scrolls sideways (never widens its bubble), a small
// language label and its own Copy (the raw code, "Copied" for 1.5 s). A block whose fence names a
// language is coloured by the highlighter, a bundle of its own (/highlight.js) loaded the first
// time one is shown; until it is here, and for a block with no language, it is plain. The colours
// come from tokens: highlight.js reports pieces of text and a class, drawn here as React
// elements, so nothing in a block is ever put in the page as markup.

import { useEffect, useState } from 'react'
import { copyText } from '../copy-text.ts'

type Entry = typeof import('../highlight-entry.ts')
export type { Token } from '../highlight-entry.ts'

/** Where the daemon serves the highlighter (commands/static-routes.ts). Through a variable, so the page's own build leaves it alone. */
const HIGHLIGHT_URL = '/highlight.js'
let loaded: Promise<Entry> | null = null
function loadHighlighter(): Promise<Entry> {
  const url: string = HIGHLIGHT_URL
  loaded ??= (import(/* @vite-ignore */ url) as Promise<Entry>).catch(e => { loaded = null; throw e })
  return loaded
}

/** The text of a block as spans (one per token class), or plain text when there are none. */
export function Tokens({ tokens, code }: { tokens: import('../highlight-entry.ts').Token[] | null; code: string }) {
  if (!tokens) return <>{code}</>
  return <>{tokens.map((t, i) => (t.cls ? <span key={i} className={`hl hl-${t.cls}`}>{t.text}</span> : t.text))}</>
}

function useTokens(code: string, lang: string | undefined) {
  const [tokens, setTokens] = useState<import('../highlight-entry.ts').Token[] | null>(null)
  useEffect(() => {
    setTokens(null)
    if (!lang) return
    let gone = false
    loadHighlighter().then(m => { if (!gone) setTokens(m.highlight(code, lang)) }, () => { /* plain stays */ })
    return () => { gone = true }
  }, [code, lang])
  return tokens
}

export function CodeBlock({ code, copy, lang, wrap }: { code: string; copy: string; lang?: string; wrap?: boolean }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('')
  const tokens = useTokens(code, lang)
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(''), 1500)
    return () => clearTimeout(t)
  }, [state])
  return (
    <div className={`chat-code min-w-0 max-w-full${wrap ? ' chat-code-wrap' : ''}`}>
      {lang && <span className="chat-code-lang" aria-hidden="true">{lang}</span>}
      <pre className={wrap ? 'whitespace-pre-wrap wrap-anywhere' : 'overflow-x-auto whitespace-pre'}><code><Tokens tokens={tokens} code={code} /></code></pre>
      <button type="button" className="chat-code-copy" aria-label={lang ? `Copy ${lang} code` : 'Copy code'}
        onClick={e => { e.stopPropagation(); copyText(copy).then(() => setState('copied'), () => setState('failed')) }}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </button>
    </div>
  )
}
