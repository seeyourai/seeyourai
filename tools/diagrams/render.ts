// The static copies of the docs' diagrams: every ```mermaid block in docs/*.md that follows a
// `<!-- diagram: NAME -->` line is drawn by the same code the docs site uses
// (docs/assets/js/diagrams.js), in chrome-headless-shell, and written to
// docs/media/diagrams/NAME.svg and NAME.png.
//
//   bun tools/diagrams/render.ts            all pages
//   bun tools/diagrams/render.ts NAME ...   only those diagrams
//
// Needs the network (Mermaid comes from its CDN, pinned in diagrams.js).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { findChrome } from '../media/lib/browser.ts'

const root = join(import.meta.dir, '..', '..')
const docs = join(root, 'docs')
const outDir = join(docs, 'media', 'diagrams')

interface Diagram { name: string; page: string; code: string }

/** The named diagrams of one page, in order. */
export function diagramsOf(page: string, text: string): Diagram[] {
  const out: Diagram[] = []
  const re = /<!--\s*diagram:\s*([a-z0-9-]+)\s*-->\s*\n```mermaid\n([\s\S]*?)\n```/g
  for (const m of text.matchAll(re)) out.push({ name: m[1]!, page, code: m[2]! })
  return out
}

const only = new Set(process.argv.slice(2))
const all = readdirSync(docs).filter(f => f.endsWith('.md')).flatMap(f => diagramsOf(f, readFileSync(join(docs, f), 'utf8')))
const names = new Map<string, string>()
for (const d of all) {
  if (names.has(d.name)) throw new Error(`diagram '${d.name}' is named twice (${names.get(d.name)} and ${d.page})`)
  names.set(d.name, d.page)
}
const todo = all.filter(d => !only.size || only.has(d.name))
if (!todo.length) throw new Error(only.size ? `no such diagram: ${[...only].join(', ')}` : 'no diagrams found')

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const script = readFileSync(join(docs, 'assets', 'js', 'diagrams.js'), 'utf8')
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#0b0b0c;color:#ececee}
  .mermaid{display:inline-block;padding:24px;background:#0b0b0c}
</style></head><body>
${todo.map(d => `<div class="language-mermaid" data-name="${d.name}"><code>${esc(d.code)}</code></div>`).join('\n')}
<script type="module">${script}</script></body></html>`

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ executablePath: findChrome(), headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'dark' })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.setContent(html, { waitUntil: 'load' })
  await page.waitForFunction(n => document.querySelectorAll('.mermaid svg').length === n, todo.length, { timeout: 30000 })
    .catch(() => { throw new Error(`not every diagram was drawn: ${errors.join('; ') || 'no error reported'}`) })
  await page.evaluate(() => document.fonts.ready)
  const boxes = await page.$$('.mermaid')
  for (const [i, d] of todo.entries()) {
    const box = boxes[i]!
    // A standalone SVG with the page's dark background, so it reads the same on a white page (GitHub's file view).
    const svg = await box.$eval('svg', s => {
      const c = s.cloneNode(true) as SVGSVGElement
      c.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      c.style.backgroundColor = '#0b0b0c'
      return c.outerHTML
    })
    writeFileSync(join(outDir, `${d.name}.svg`), `${svg}\n`)
    writeFileSync(join(outDir, `${d.name}.png`), await box.screenshot())
    console.log(`docs/media/diagrams/${d.name}.svg + .png  (${d.page})`)
  }
  if (errors.length) console.error(`page errors: ${errors.join('; ')}`)
} finally {
  await browser.close()
}
