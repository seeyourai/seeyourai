// The syntax highlighter, as a bundle of its own (/highlight.js, built like /canvas.js): the page
// imports it the first time a code block names a language, so the dashboard's main bundle carries
// none of it. highlight.js core with a handful of languages. It hands back TOKENS, never HTML: its
// output (escaped text in <span class="hljs-…">) is read here into {cls, text} pieces that the
// page draws as React elements, so no code is ever put in the page as markup.

import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('css', css)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('kotlin', kotlin)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('python', python)
hljs.registerLanguage('swift', swift)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('yaml', yaml)

/** What people write after the fence, and the language it means. */
const ALIASES: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', typescript: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', javascript: 'javascript',
  json: 'json', jsonc: 'json',
  bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  python: 'python', py: 'python',
  kotlin: 'kotlin', kt: 'kotlin',
  swift: 'swift',
  yaml: 'yaml', yml: 'yaml',
  diff: 'diff', patch: 'diff',
  markdown: 'markdown', md: 'markdown',
  css: 'css',
  html: 'xml', xml: 'xml', svg: 'xml',
}

/** The language a fence tag names, or null (no guessing: an unknown or missing tag is plain). */
export function languageOf(tag: string | undefined): string | null {
  return tag ? ALIASES[tag.toLowerCase()] ?? null : null
}

export interface Token { text: string; cls?: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" }
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, e: string) => ENTITIES[e]!)

/** highlight.js's markup (escaped text and <span class="hljs-…"> only) as flat tokens; the innermost class wins. Exported for tests. */
export function tokensOf(markup: string): Token[] {
  const out: Token[] = []
  const stack: (string | undefined)[] = []
  const re = /<span class="([^"]*)">|<\/span>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(markup))) {
    if (m[1] !== undefined) stack.push(m[1].replace(/^hljs-/, '').split(/[\s_]+/)[0])
    else if (m[0] === '</span>') stack.pop()
    else if (m[2]) {
      const cls = stack[stack.length - 1]
      const text = unescape(m[2])
      const last = out[out.length - 1]
      if (last && last.cls === cls) last.text += text
      else out.push(cls ? { text, cls } : { text })
    } else break
  }
  return out
}

/** `code` as tokens in the language the fence tag names; null when there is none to use. Never throws. */
export function highlight(code: string, tag: string | undefined): Token[] | null {
  const language = languageOf(tag)
  if (!language) return null
  try {
    return tokensOf(hljs.highlight(code, { language, ignoreIllegals: true }).value)
  } catch {
    return null
  }
}
