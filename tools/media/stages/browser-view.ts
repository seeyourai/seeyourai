// Live browser view stage: helperbot on demo-host with a real chrome-headless-shell
// viewing a local example HTML page, plus an owner session so /ws/browser/helperbot streams.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { authDir, digest, loadAuth, saveAuth } from '../../../src/lib/access/auth-store.ts'
import { NOTE_FILE } from '../../../src/lib/browser/page-notes.ts'
import { browserProfileDir } from '../../../src/lib/browser/agent-browser.ts'
import { recordSignIn, saveSites } from '../../../src/lib/browser/signed-in.ts'
import { applyShow, CANVAS_FILE, emptyCanvas } from '../../../src/lib/channels/canvas.ts'
import { startExample, type StageCtx } from '../lib/serve-kit.ts'

/** The example order page. The scene's ready check and the picture's address bar name it. */
export const EXAMPLE_PORT = 4392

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

/** An example sign-in page (a made-up shop), for the sign-in mode pictures. */
const SIGNIN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Garden Supply Co. — Sign in</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 32px 20px; background: #f7f8f6; color: #1a241b; }
    .card { max-width: 380px; margin: 0 auto; background: #fff; border: 1px solid #dce2dc; border-radius: 12px; padding: 24px; }
    .brand { font-size: 13px; font-weight: 600; color: #4a6b4e; letter-spacing: 0.04em; text-transform: uppercase; }
    h1 { font-size: 22px; margin: 10px 0 18px; }
    label { display: block; font-size: 13px; color: #5b675d; margin: 12px 0 4px; }
    .field { border: 1px solid #c9d2c9; border-radius: 8px; height: 40px; }
    .button { margin-top: 20px; background: #2f6b3c; color: #fff; border-radius: 8px; height: 42px; display: grid; place-items: center; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <span class="brand">Garden Supply Co.</span>
    <h1>Sign in</h1>
    <label>Email</label><div class="field"></div>
    <label>Password</label><div class="field"></div>
    <div class="button">Sign in</div>
  </div>
</body>
</html>`

const SLIDE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Example slides — Community garden</title>
  <style>
    body { margin: 0; background: #e4eee3; color: #163e31; font-family: system-ui, sans-serif; }
    main { box-sizing: border-box; min-height: 100vh; display: grid; align-content: center; padding: 8vw; }
    h1 { font-size: clamp(28px, 6vw, 72px); line-height: 1.05; margin: 0; }
    p { font-size: clamp(16px, 2.5vw, 30px); margin: 0 0 1em; }
    h1 + p { margin: 1em 0 0; }
    /* Keep the compositor painting while the client attaches to the screencast. */
    body::after { content: ""; position: fixed; right: 0; bottom: 0; width: 2px; height: 2px; animation: repaint 1s alternate infinite; }
    @keyframes repaint { from { background: #e4eee3; } to { background: #c8d8c7; } }
  </style>
</head>
<body>
  <main>
    <p>Slide 2 of 4</p>
    <h1>Community garden</h1>
    <p>What we’ll plant this spring</p>
  </main>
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
  const slides = ctx.arg === 'slides'
  const notes = ctx.arg === 'notes'
  const signIns = ctx.arg === 'signins'
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(dir, { recursive: true })
  mkdirSync(threads, { recursive: true })

  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
  if (slides) writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))

  writeFileSync(
    join(threads, slides ? 'voice.jsonl' : 'main.jsonl'),
    [
      JSON.stringify({ id: 'm1', direction: 'in', text: slides ? 'Can you show me the example slides?' : 'Can you check the status of my Garden Supply order?', ts: new Date(ctx.now - 90_000).toISOString() }),
      JSON.stringify({ id: 'm2', direction: 'out', text: slides ? 'The example slides are in your canvas. Use the buttons to move through them.' : 'I opened the order page in my browser and put the live view in your canvas. Order #4821 is shipped and due Thursday.', ts: new Date(ctx.now - 30_000).toISOString() }),
    ].join('\n') + '\n',
  )

  const set = applyShow(emptyCanvas('helperbot'), {
    view: 'browser',
    title: slides ? 'Example slides' : 'Browser',
    controls: slides ? [
      { id: 'prev', label: 'Prev' },
      { id: 'next', label: 'Next', variant: 'primary' },
      { id: 'slide-4', label: 'Jump to slide 4' },
    ] : undefined,
  }, new Date(ctx.now - 30_000))
  if (!set.ok) throw new Error(set.error)
  writeFileSync(join(web, CANVAS_FILE), JSON.stringify(set.state))

  // One pin, on the order page, where the delivery date is; the agent has not resolved it.
  if (notes) {
    writeFileSync(join(web, NOTE_FILE), JSON.stringify({
      v: 1,
      next: 2,
      notes: [{ n: 1, text: 'Is this date still right?', page: `http://127.0.0.1:${EXAMPLE_PORT}/order.html`, x: 200, y: 157, ts: new Date(ctx.now - 60_000).toISOString() }],
    }))
  }

  // Two sites the owner signed the agent in to (made-up names); the agent last opened the first an hour ago.
  if (signIns) {
    const at = (ms: number) => new Date(ctx.now - ms)
    const sites = recordSignIn(recordSignIn([], 'example.com', at(3 * 86_400_000)), 'example.org', at(9 * 86_400_000))
    saveSites(browserProfileDir(home, 'helperbot'), sites.map(s => (s.site === 'example.com' ? { ...s, lastUsedAt: at(3_600_000).toISOString(), also: ['login.example'] } : s)))
  }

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

  // The port is fixed on purpose: the address bar in the picture shows it, and a picture
  // that changes with the port would fail the churn check. Say so plainly if it is taken.
  let exampleServer: ReturnType<typeof Bun.serve>
  try {
    exampleServer = Bun.serve({
      port: EXAMPLE_PORT,
      hostname: '127.0.0.1',
      fetch: req => new Response(new URL(req.url).pathname === '/signin' ? SIGNIN_HTML : slides ? SLIDE_HTML : EXAMPLE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    })
  } catch (err) {
    throw new Error(`browser-view needs 127.0.0.1:${EXAMPLE_PORT} for its example page and it is in use; stop what is using it and run again (${err instanceof Error ? err.message : String(err)})`)
  }

  await startExample({ ctx, hasSession: () => true })

  const epRes = await fetch(`http://127.0.0.1:${ctx.port}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
  if (!epRes.ok) throw new Error(`could not start agent browser: ${await epRes.text()}`)
  const { wsEndpoint } = (await epRes.json()) as { wsEndpoint: string }

  const browser = await chromium.connectOverCDP(wsEndpoint)
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = context.pages()[0] ?? (await context.newPage())
  // The first site keeps two lasting cookies (made-up values); the second has none left, as after the site ended it.
  if (signIns) {
    const expires = Math.floor(ctx.now / 1000) + 30 * 86_400
    await context.addCookies([
      { name: 'session', value: 'example', domain: '.example.com', path: '/', expires, secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'remember', value: 'example', domain: 'example.com', path: '/', expires, secure: true, httpOnly: true, sameSite: 'Lax' },
    ])
  }
  await page.goto(`http://127.0.0.1:${exampleServer.port}/${slides ? 'slides.html' : 'order.html'}`, { waitUntil: 'load' })
}
