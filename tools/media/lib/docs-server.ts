// docs/ as plain files, for the buddy pictures: the live buddy on buddy-sdk.html is
// docs/assets/buddy/demo.js, which needs nothing from Jekyll. /media/buddy.html is a bare page
// with the site's styles and the demo, as wide as the docs' text column, so no site chrome
// (and no Jekyll) is needed to shoot it.

import { existsSync, statSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { REPO } from './example-home.ts'

const DOCS = join(REPO, 'docs')
/** The width of the docs' text column, which is how wide the buddy's stage is on the site. */
export const COLUMN = 736

const BUDDY_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="dark">
<link rel="stylesheet" href="/assets/css/site.css"><link rel="stylesheet" href="/assets/buddy/demo.css">
<style>body{margin:0;padding:0;background:var(--bg)} .doc{width:${COLUMN}px;max-width:none;margin:0;padding:0} .bd{margin:0}</style>
</head><body><main class="doc"><div id="buddy-demo" class="bd"></div></main>
<script type="module" src="/assets/buddy/demo.js"></script></body></html>`

export function serveDocs(): { url: string; stop: () => void } {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname)
      if (path === '/media/buddy.html') return new Response(BUDDY_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      const file = normalize(join(DOCS, path))
      if (!file.startsWith(DOCS + '/') || !existsSync(file) || !statSync(file).isFile()) return new Response('not found', { status: 404 })
      return new Response(Bun.file(file))
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}
