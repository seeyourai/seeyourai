// Live browser view stage: helperbot on demo-host with a real chrome-headless-shell
// viewing a local example HTML page, plus an owner session so /ws/browser/helperbot streams.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { authDir, digest, loadAuth, saveAuth } from '../../../src/lib/access/auth-store.ts'
import { applyShow, CANVAS_FILE, emptyCanvas } from '../../../src/lib/channels/canvas.ts'
import { startExample, type StageCtx } from '../lib/serve-kit.ts'

export const MEDIA_OWNER_TOKEN = 'media-owner-session-token'

const EXAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Garden Supply Co. — Order #4821</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 32px; background: #f7f8f6; color: #1a241b; }
    .card { max-width: 620px; margin: 0 auto; background: #fff; border: 1px solid #dce2dc; border-radius: 12px; padding: 24px; }
    .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #eef1ee; padding-bottom: 16px; margin-bottom: 18px; }
    .brand { font-size: 13px; font-weight: 600; color: #4a6b4e; letter-spacing: 0.04em; text-transform: uppercase; }
    .badge { background: #e6f4ea; color: #1e6b34; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; }
    h1 { font-size: 22px; margin: 0 0 6px; }
    .sub { color: #5b675d; font-size: 14px; margin: 0 0 20px; }
    .row { display: flex; justify-content: space-between; padding: 10px 0; border-top: 1px solid #eef1ee; font-size: 14px; }
    .total { font-weight: 700; font-size: 15px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <span class="brand">Garden Supply Co.</span>
      <span class="badge">Shipped</span>
    </div>
    <h1>Order #4821</h1>
    <p class="sub">Estimated delivery: Thursday, Dec 10 · Tracking #GS-90412</p>
    <div class="row"><span>Cedar raised bed kit (4 × 4 ft)</span><span>$128.00</span></div>
    <div class="row"><span>Organic compost (2 bags)</span><span>$24.00</span></div>
    <div class="row total"><span>Total</span><span>$152.00</span></div>
  </div>
</body>
</html>`

export async function serve(ctx: StageCtx): Promise<void> {
  if (!process.env.SEEYOURAI_BROWSER_BIN && process.env.SEEYOURAI_MEDIA_CHROME) {
    process.env.SEEYOURAI_BROWSER_BIN = process.env.SEEYOURAI_MEDIA_CHROME
  }
  const home = join(ctx.root, '.seeyourai')
  const dir = join(ctx.root, 'bots', 'helperbot')
  const web = join(home, 'channels', 'helperbot', 'web')
  const threads = join(web, 'threads')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(dir, { recursive: true })
  mkdirSync(threads, { recursive: true })

  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')

  writeFileSync(
    join(threads, 'main.jsonl'),
    [
      JSON.stringify({ id: 'm1', direction: 'in', text: 'Can you check the status of my Garden Supply order?', ts: new Date(ctx.now - 90_000).toISOString() }),
      JSON.stringify({ id: 'm2', direction: 'out', text: 'I opened the order page in my browser and put the live view in your canvas. Order #4821 is shipped and due Thursday.', ts: new Date(ctx.now - 30_000).toISOString() }),
    ].join('\n') + '\n',
  )

  const set = applyShow(emptyCanvas('helperbot'), { view: 'browser', title: 'Browser' }, new Date(ctx.now - 30_000))
  if (!set.ok) throw new Error(set.error)
  writeFileSync(join(web, CANVAS_FILE), JSON.stringify(set.state))

  const aDir = authDir(home)
  const state = await loadAuth(aDir)
  const key = await digest(MEDIA_OWNER_TOKEN)
  await saveAuth(aDir, {
    ...state,
    enforce: true,
    sessions: {
      ...state.sessions,
      [key]: {
        label: 'Owner Mac',
        scope: 'full',
        createdAt: ctx.now - 3_600_000,
        expiresAt: ctx.now + 86_400_000,
      },
    },
  })

  const exampleServer = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response(EXAMPLE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
  })

  await startExample({ ctx, hasSession: () => true })

  const epRes = await fetch(`http://127.0.0.1:${ctx.port}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
  if (!epRes.ok) throw new Error(`could not start agent browser: ${await epRes.text()}`)
  const { wsEndpoint } = (await epRes.json()) as { wsEndpoint: string }

  const browser = await chromium.connectOverCDP(wsEndpoint)
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = context.pages()[0] ?? (await context.newPage())
  await page.goto(`http://127.0.0.1:${exampleServer.port}/order.html`, { waitUntil: 'load' })
}
