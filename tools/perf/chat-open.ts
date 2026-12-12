// bun tools/perf/chat-open.ts [messages] [--keep]
//
// How long the dashboard takes to open an agent's chat on a busy, made-up machine: 15 agents, one
// long chat thread (default 20,000 messages, pictures among them), big boards, and transcripts. The
// real dashboard (startDaemon) runs in a child process with a clean environment (HOME, PATH and
// SEEYOURAI_HOME all inside a temp folder; nothing off loopback answers), and chrome-headless-shell
// opens the chat. Prints every request the page made on open with its time, the bundle's size, and
// when the newest message was on screen. Every name and message in it is invented.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newTaskFile } from '../../src/lib/bot/board.ts'
import { escapeCwd } from '../../src/lib/claude/transcript.ts'
import { writeExampleSession, type ExampleAgent } from '../capacity/example-tree.ts'
import { freePort } from '../capacity/stage.ts'

const MIN = 60_000
const H = 60 * MIN
const BOTS = ['helperbot', 'notesbot', 'buildbot', 'gardenbot', 'docsbot', 'testbot', 'mailbot', 'calendarbot',
  'shopbot', 'travelbot', 'readerbot', 'photobot', 'musicbot', 'recipebot', 'fitbot']
const OPEN = 'helperbot'

const TALK: [string, string][] = [
  ['Can you find the ferry times for Saturday?', 'The first boat leaves at 08:15 and the last one back is at 19:40.'],
  ['What should I plant in the raised bed this week?', 'Lettuce and spinach do well now. Peas can go in along the fence.'],
  ['Add oat milk and lemons to the shopping list.', 'Done. The list has 9 things on it now.'],
  ['Summarise the build failures from last night.', 'Two failures: a flaky date test and a missing fixture.\n\n```ts\nexpect(parse("2026-01-01")).toEqual(day(1))\n```\n\nBoth fixed on the branch; the rerun is green.'],
]

/** The made-up machine. `root` is HOME of the dashboard's process. */
function writeMachine(root: string, messages: number, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  const claude = join(root, '.claude', 'projects')
  mkdirSync(botsDir, { recursive: true })
  BOTS.forEach((b, bi) => {
    const dir = join(root, 'bots', b)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b}\n`)
    writeFileSync(join(botsDir, `${b}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
    // A board on every agent: the first three busy (500 cards), the rest a few dozen.
    const cards = bi < 3 ? 500 : 40
    const tasks = join(dir, 'backlog', 'tasks')
    mkdirSync(tasks, { recursive: true })
    mkdirSync(join(dir, 'backlog', 'drafts'), { recursive: true })
    const prefix = b.slice(0, 3)
    writeFileSync(join(dir, 'backlog', 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n`)
    for (let i = 0; i < cards; i++) {
      const id = `${prefix.toUpperCase()}-${i + 1}`
      const status = i % 10 === 0 ? 'In Progress' : i % 3 === 0 ? 'To Do' : 'Done'
      writeFileSync(join(tasks, `${id.toLowerCase()} - Example card ${i + 1}.md`), newTaskFile({
        id, title: `Example card ${i + 1}`, status, assignee: [`@${b}`], labels: [], ordinal: (i + 1) * 1000,
        description: 'A made-up card with a few lines of description.\n\n- one\n- two\n- three\n'.repeat(4),
      }, new Date(now - (i + 1) * H)))
    }
    // A chat thread on every agent: the one we open is long, the rest short.
    const threads = join(home, 'channels', b, 'web', 'threads')
    const attachments = join(home, 'channels', b, 'web', 'attachments')
    mkdirSync(threads, { recursive: true })
    mkdirSync(attachments, { recursive: true })
    const n = b === OPEN ? messages : 200
    const file = join(threads, 'voice.jsonl')
    writeFileSync(file, '')
    let buf = ''
    for (let i = 0; i < n; i++) {
      const [ask, answer] = TALK[Math.floor(i / 2) % TALK.length]!
      let text = `${i % 2 === 0 ? ask : answer} (${Math.floor(i / 2) + 1})`
      if (i % 50 === 0) {
        const id = `pic-${i}.png`
        if (i % 1000 === 0) writeFileSync(join(attachments, id), Buffer.alloc(2048))
        text = `[attached image: ${join(attachments, id)}]\n${text}`
      }
      buf += JSON.stringify({ id: `m${String(i + 1).padStart(6, '0')}`, direction: i % 2 === 0 ? 'in' : 'out', text, ts: new Date(now - (n - i) * 2 * MIN).toISOString() }) + '\n'
      if (i % 40 === 3) buf += JSON.stringify({ kind: 'reaction', target: `m${String(i).padStart(6, '0')}`, emoji: '👍', by: 'human', text: '', ts: new Date(now - (n - i) * 2 * MIN).toISOString() }) + '\n'
      if (buf.length > 1 << 20) { appendFileSync(file, buf); buf = '' }
    }
    appendFileSync(file, buf)
    // Transcripts: a lead session with a few sub-agents each; the first agents' leads are long.
    const agents: ExampleAgent[] = Array.from({ length: 6 }, (_, i) => ({
      id: `${String(bi).padStart(2, '0')}b2c3d4e5f6${String(i).padStart(4, '0')}`, model: 'claude-opus-5', description: `Example task ${i}`,
      startAgo: (60 - i * 5) * MIN, runMs: i % 3 ? 10 * MIN : 0, running: i % 3 === 0, turns: 6,
      usage: { input: 5, output: 900, cacheRead: 40_000, cacheWrite: 3_000 }, padBytes: 50_000,
    }))
    const session = `${String(bi).padStart(8, '0')}-0000-4000-8000-000000000000`
    writeExampleSession({ root: claude, botDir: dir, session, leadModel: 'claude-opus-5', agents, now })
    if (bi < 4) {
      const lead = join(claude, escapeCwd(dir), `${session}.jsonl`)
      const chunk = (JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'y'.repeat(64 * 1024) }] }, timestamp: new Date(now - 2 * MIN).toISOString() }) + '\n').repeat(16)
      while (statSync(lead).size < 40 * 1024 * 1024) appendFileSync(lead, chunk)
      utimesSync(lead, new Date(now - MIN), new Date(now - MIN))
    }
  })
  // Stand-in programs: no tmux server, no processes, a made-up host.
  const bin = join(root, 'bin')
  mkdirSync(bin, { recursive: true })
  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  sh('hostname', 'echo demo-host')
  sh('tailscale', 'exit 1')
}

if (process.argv[2] === '--serve') {
  const [root, port] = process.argv.slice(3) as [string, string]
  const { fence, startExample } = await import('../media/lib/serve-kit.ts')
  fence()
  await startExample({ ctx: { root, port: Number(port), now: Date.now(), host: 'demo-host' }, hasSession: () => true })
  console.log(`READY ${port}`)
  // Under --profile the parent asks this process to end, so the profile is written.
  process.on('SIGINT', () => process.exit(0))
  await new Promise(() => {})
}

const messages = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 20_000)
const keep = process.argv.includes('--keep')
const profile = process.argv.find(a => a.startsWith('--profile='))?.slice(10)
const root = mkdtempSync(join(tmpdir(), 'syai-perf-chat-'))
let child: ReturnType<typeof Bun.spawn> | undefined
try {
  const t0 = performance.now()
  writeMachine(root, messages, Date.now())
  const threadBytes = statSync(join(root, '.seeyourai', 'channels', OPEN, 'web', 'threads', 'voice.jsonl')).size
  console.log(`machine written in ${Math.round(performance.now() - t0)} ms: ${BOTS.length} agents, ${messages} messages (${(threadBytes / 1e6).toFixed(1)} MB thread)`)
  const port = freePort()
  child = Bun.spawn([process.execPath, ...(profile ? ['--cpu-prof-md', `--cpu-prof-dir=${profile}`] : []), import.meta.path, '--serve', root, String(port)], {
    cwd: root, stdout: 'pipe', stderr: 'inherit',
    env: {
      HOME: root, USER: 'demo', LOGNAME: 'demo', SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TZ: 'UTC',
      PATH: `${join(root, 'bin')}:${join(process.execPath, '..')}:/usr/bin:/bin`,
      SEEYOURAI_HOME: join(root, '.seeyourai'), SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off',
      SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(root, '.seeyourai'),
      SEEYOURAI_TLS_PORT: String(freePort()), TMUX_TMPDIR: join(root, 'tmux'), CLAUDE_CONFIG_DIR: join(root, '.claude'),
    },
  })
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
  for (let seen = ''; !seen.includes('READY');) {
    const { value, done } = await reader.read()
    if (done) throw new Error('the dashboard did not start')
    seen += new TextDecoder().decode(value)
  }
  const base = `http://127.0.0.1:${port}`
  if (process.argv.includes('--idle')) {
    // No page, no browser: what the dashboard does on its own, and how fast it answers meanwhile.
    for (let i = 0; i < 15; i++) {
      const tp = performance.now()
      await (await fetch(`${base}/healthz`)).text()
      console.log(`  idle probe /healthz ${Math.round(performance.now() - tp)} ms`)
      await Bun.sleep(2000)
    }
    child.kill('SIGINT')
    await child.exited
    process.exit(0)
  }
  // The bundle is built on first request in a checkout (a release binary carries it built): build it now.
  const tb = performance.now()
  // A dashboard busy starting up can drop the first connection: try again.
  let html = ''
  for (let i = 0; ; i++) {
    try { html = await (await fetch(`${base}/`)).text(); break } catch (e) { if (i >= 4) throw e; console.log(`  / failed (${e instanceof Error ? e.message : String(e)}), again`) }
  }
  console.log(`  / ${Math.round(performance.now() - tb)} ms`)
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map(m => m[1]!)
  for (const s of assets) {
    const ta = performance.now()
    const b = await (await fetch(new URL(s, base))).arrayBuffer()
    console.log(`  ${s} ${b.byteLength} B ${Math.round(performance.now() - ta)} ms`)
  }
  console.log(`first page load (builds the bundle in a checkout): ${Math.round(performance.now() - tb)} ms`)
  // Wait for the start-up work to settle: five quick answers in a row (or three minutes).
  const ts = performance.now()
  for (let ok = 0, worst = 0; ok < 5 && performance.now() - ts < 180_000;) {
    const tp = performance.now()
    await (await fetch(`${base}/healthz`)).text()
    const ms = performance.now() - tp
    worst = Math.max(worst, ms)
    ok = ms < 50 ? ok + 1 : 0
    if (ok === 5) console.log(`settled ${Math.round(performance.now() - ts)} ms after the first page; slowest /healthz meanwhile ${Math.round(worst)} ms`)
    await Bun.sleep(500)
  }
  if (process.argv.includes('--api')) {
    // No browser: each API the chat open asks for, one at a time, three times (cold, then warm).
    const paths = ['/api/bots', '/api/fleet', `/api/bot/${OPEN}/helpers`, `/api/bot/${OPEN}/state`, `/api/bot/${OPEN}/board`,
      `/api/bot/${OPEN}/board/feed?limit=60`, '/api/board/work', '/api/board/waiting', `/api/bot/${OPEN}/activity?limit=100`,
      `/api/chat/${OPEN}/threads`, `/api/chat/${OPEN}/threads/voice?limit=100`, `/api/bot-inventory?bot=${OPEN}`, `/api/jobs?agent=${OPEN}`,
      `/api/bot-states?bots=${OPEN}`]
    for (const p of paths) {
      const times: number[] = []
      let status = 0
      for (let i = 0; i < (process.env.PERF_REPEAT ? Number(process.env.PERF_REPEAT) : 3); i++) {
        const tp = performance.now()
        const r = await fetch(`${base}${p}`)
        await r.arrayBuffer()
        status = r.status
        times.push(Math.round(performance.now() - tp))
      }
      console.log(`  ${times.map(t => String(t).padStart(5)).join(' ')} ms  ${status}  ${p}`)
    }
    child.kill('SIGINT')
    await child.exited
    process.exit(0)
  }
  // browser.ts is checked with the DOM lib (tools/media/tsconfig.json); this file is server code, so it is loaded by a path tsc does not follow.
  const { launch } = (await import(new URL('../media/lib/browser.ts', import.meta.url).href)) as { launch: () => Promise<import('playwright-core').Browser> }
  const browser = await launch()
  // Round 1 and 2 each in a new browser profile (nothing kept); round 3 on open the chat again in round 2's, as a person coming back
  // does (--rounds=N, default 3). Each round's newest-message time is kept, and their medians printed at the end.
  const rounds = Math.max(3, Number(process.argv.find(a => a.startsWith('--rounds='))?.slice(9) ?? 3))
  const results: { round: number; shown: number; seen: number }[] = []
  let kept: import('playwright-core').BrowserContext | null = null
  for (let round = 1; round <= rounds; round++) {
    // --phone: a phone's screen, a phone's CPU (4x slower) and a home network (30 Mbit/s, 10 ms).
    const phone = process.argv.includes('--phone')
    const context: import('playwright-core').BrowserContext = round >= 3 && kept ? kept : await browser.newContext(phone ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 900 } })
    if (round === 2) kept = context
    const page = await context.newPage()
    if (phone) {
      const c = await page.context().newCDPSession(page)
      await c.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await c.send('Network.enable')
      await c.send('Network.emulateNetworkConditions', { offline: false, latency: 10, downloadThroughput: 30e6 / 8, uploadThroughput: 10e6 / 8 })
    }
    // The page's own work: every main-thread task over 50 ms, from the first script on.
    await page.addInitScript(`window.__long = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]) }).observe({ type: 'longtask', buffered: true })`)
    // When the newest message is first in the page's text (in-page clock, rAF), apart from Playwright's visible check.
    const lastText = `(${Math.floor((messages - 1) / 2) + 1})`
    await page.addInitScript(`window.__seen = 0; const tick = () => { if (document.body && document.body.innerText.includes(${JSON.stringify(lastText)})) { window.__seen = Math.round(performance.now()); return } requestAnimationFrame(tick) }; requestAnimationFrame(tick)`)
    // --frames[=SECONDS] [--path=/talk?bot=helperbot]: count the page's animation frames, timers and
    // permission reads over a quiet stretch with the chat open (what keeps a phone's CPU busy).
    const framesArg = process.argv.find(a => a === '--frames' || a.startsWith('--frames='))
    if (framesArg) await page.addInitScript(`window.__n = { raf: 0, interval: 0, timeout: 0 }; window.__who = {}; const who = (k, ms) => { const key = k + ' ' + ms + 'ms ' + ((new Error().stack || '').split('\\n')[3] || '').trim().slice(-80); window.__who[key] = (window.__who[key] || 0) + 1 }; const R = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = f => { window.__n.raf++; return R(f) }; const I = window.setInterval.bind(window); window.setInterval = (f, ms, ...a) => { who('interval', ms); return I(typeof f === 'function' ? (...x) => { window.__n.interval++; return f(...x) } : f, ms, ...a) }; const T = window.setTimeout.bind(window); window.setTimeout = (f, ms, ...a) => { who('timeout', ms); window.__n.timeout++; return T(f, ms, ...a) }`)
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(`  console ${m.type()}: ${m.text().slice(0, 200)}`) })
    const rows: { url: string; start: number; ms: number; bytes: number }[] = []
    const t = Date.now()
    page.on('requestfinished', async r => {
      const tm = r.timing()
      const sizes = await r.sizes().catch(() => ({ responseBodySize: 0 }))
      rows.push({ url: r.url().replace(base, ''), start: Math.round(tm.startTime - t), ms: Math.round(tm.responseEnd), bytes: sizes.responseBodySize })
    })
    const sockets: { url: string; at: number }[] = []
    page.on('websocket', ws => sockets.push({ url: ws.url().replace(base.replace('http', 'ws'), ''), at: Date.now() - t }))
    const trace = process.argv.find(a => a.startsWith('--trace='))?.slice(8)
    if (trace) await browser.startTracing(page, { path: `${trace}-${round}.json`, categories: ['devtools.timeline', 'v8.execute', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'loading', 'toplevel'] })
    const jsprof = process.argv.find(a => a.startsWith('--jsprof='))?.slice(9)
    const cdp = jsprof ? await page.context().newCDPSession(page) : null
    if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start') }
    const openPath = process.argv.find(a => a.startsWith('--path='))?.slice(7) ?? `/bot/${OPEN}`
    let perms = 0
    const permUrls: string[] = []
    page.on('request', r => { if (/\/permissions/.test(r.url())) { perms++; permUrls.push(`${r.method()} ${r.url().replace(base, '')}`) } })
    await page.goto(`${base}${openPath}`, { waitUntil: 'commit', timeout: 120_000 })
    const last = `(${Math.floor((messages - 1) / 2) + 1})`
    await page.getByText(last, { exact: false }).first().waitFor({ timeout: 120_000 })
    const shown = Date.now() - t
    if (trace) await browser.stopTracing()
    if (cdp) writeFileSync(`${jsprof}-${round}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile))
    await page.waitForTimeout(1500)
    if (framesArg) {
      const secs = Number(framesArg.split('=')[1] ?? 30)
      const read = () => page.evaluate('({ ...window.__n, canvases: document.querySelectorAll("canvas").length })') as Promise<{ raf: number; interval: number; timeout: number; canvases: number }>
      const [from, p0] = [await read(), perms]
      await page.waitForTimeout(secs * 1000)
      const to = await read()
      console.log(`  QUIET ${secs} s with ${openPath} open: rAF calls ${to.raf - from.raf}, setInterval firings ${to.interval - from.interval}, setTimeout calls ${to.timeout - from.timeout}, permission reads ${perms - p0}, canvases ${to.canvases} (page ${page.url().replace(base, '')}; totals so far: rAF ${to.raf}, interval ${to.interval}, timeout ${to.timeout})`)
    }
    // --cpu[=SECONDS]: the page's own CPU (CDP Performance metrics: main-thread TaskDuration, ScriptDuration) over a quiet stretch.
    const cpuArg = process.argv.find(a => a === '--cpu' || a.startsWith('--cpu='))
    if (cpuArg) {
      const secs = Number(cpuArg.split('=')[1] ?? 30)
      const c = await page.context().newCDPSession(page)
      await c.send('Performance.enable')
      const read = async () => Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value])) as Record<string, number>
      const a = await read()
      await page.waitForTimeout(secs * 1000)
      const b = await read()
      const d = (k: string) => (b[k]! - a[k]!)
      console.log(`  CPU over ${secs} s quiet with ${openPath} open: TaskDuration ${d('TaskDuration').toFixed(2)} s (${(d('TaskDuration') / secs * 100).toFixed(1)}% of a core), ScriptDuration ${d('ScriptDuration').toFixed(2)} s, LayoutDuration ${d('LayoutDuration').toFixed(2)} s, RecalcStyleDuration ${d('RecalcStyleDuration').toFixed(2)} s`)
    }
    if (framesArg) console.log('  timers by source:', JSON.stringify(await page.evaluate('window.__who'), null, 1))
    if (framesArg) console.log(`  permission requests: ${[...new Set(permUrls)].join(', ')} (${permUrls.length} in all)`)
    console.log(`\nround ${round}: newest message on screen after ${shown} ms`)
    for (const r of rows.sort((a, b) => b.ms - a.ms).slice(0, 25)) console.log(`  ${String(r.ms).padStart(6)} ms  start +${String(r.start).padStart(5)}  ${String(r.bytes).padStart(9)} B  ${r.url}`)
    console.log(`  requests: ${rows.length}; websockets: ${sockets.map(s => `${s.url} @${s.at}ms`).join(', ')}`)
    const perf = await page.evaluate(`(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), long: window.__long } })()`) as { dcl: number; load: number; long: [number, number][] }
    const seen = await page.evaluate('window.__seen') as number
    results.push({ round, shown, seen })
    console.log(`  DOMContentLoaded ${perf.dcl} ms, load ${perf.load} ms, newest message in the page's text at ${seen} ms`)
    console.log(`  page tasks over 50 ms (start+duration): ${perf.long.filter(([at]) => at < shown).map(([at, d]) => `+${at}:${d}`).join(' ')} = ${perf.long.filter(([at]) => at < shown).reduce((a, [, d]) => a + d, 0)} ms`)
    const firsts = rows.filter(r => r.start < shown).sort((a, b) => a.start - b.start).map(r => `+${r.start}(${r.ms}) ${r.url.replace(/^\/api\//, '')}`)
    console.log(`  by start: ${firsts.join(' | ')}`)
    await page.close()
    if (context !== kept) await context.close()
  }
  await kept?.close()
  const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)]! : 0 }
  const again = results.filter(r => r.round >= 3)
  console.log(`\nnewest message in the page's text: first open ${results[0]?.seen} ms, fresh profile ${results[1]?.seen} ms, opened again (median of ${again.length}) ${median(again.map(r => r.seen))} ms [${again.map(r => r.seen).join(' ')}]`)
  console.log(`newest message on screen (Playwright): first open ${results[0]?.shown} ms, fresh profile ${results[1]?.shown} ms, opened again (median) ${median(again.map(r => r.shown))} ms`)
  await browser.close()
  // The dashboard's memory (macOS `footprint`, not RSS): it has to stay under 0.5 GB.
  const fp = Bun.spawnSync(['footprint', '-p', String(child.pid)], { stdout: 'pipe', stderr: 'pipe' }).stdout.toString()
  console.log(`\ndashboard ${/Footprint: ([\d.]+ [KMG]?B)/.exec(fp)?.[0] ?? 'footprint: not measured'}`)
} finally {
  // SIGINT: the dashboard's process ends itself, so a --profile is written.
  child?.kill('SIGINT')
  await child?.exited
  if (keep) console.log(`kept ${root}`)
  else rmSync(root, { recursive: true, force: true })
}
