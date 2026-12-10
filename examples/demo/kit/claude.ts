// Stand-in for Claude Code in the demo: no model, no account, no network. It runs
// the real channel servers and answers from examples/demo/seed/bots/<bot>/script.json.
// Compiled to a program named `claude`, because that is what the harness looks for.
import { existsSync, readFileSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { TESTED_CLAUDE } from '../../../src/lib/claude/claude-version.ts'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
const argv = process.argv.slice(2)
if (argv.includes('--version') || argv.includes('-v')) { console.log(`${TESTED_CLAUDE} (Claude Code)`); process.exit(0) }
const D = process.env.SEEYOURAI_DEMO_DIR ?? '/tmp/demo'
if (argv[0] === 'auth') { await auth(argv[1]); process.exit(0) }
/** Nobody signs in and nothing is asked anywhere: any code will do. */
async function auth(what?: string) {
  const f = join(D, 'run/signed-in')
  if (what === 'status') return console.log(JSON.stringify({ loggedIn: existsSync(f) }))
  if (what !== 'login') process.exit(1)
  console.log('(demo: a stand-in for Claude Code, nobody signs in)')
  console.log('Open this link: https://claude.ai/oauth/authorize?demo=not-a-real-link\n')
  process.stdout.write('Paste the code here > ')
  for await (const b of process.stdin) if (/[\r\n]/.test(b.toString())) break
  writeFileSync(f, '')
  console.log('\nLogin successful.')
}
const cwd = process.env.BOT_DIR ?? process.cwd()
const bot = process.env.BOT_NAME || basename(cwd)
type Step = { tool?: string; arg?: string; out?: string; ms?: number; append?: { file: string; text: string }; mail?: { to: string; subject: string; body: string } }
type Rule = { on: string; steps?: Step[]; say: string; silent?: boolean }
const script = JSON.parse(readFileSync(join(D, 'scripts', `${bot}.json`), 'utf8')) as { rules: Rule[]; history: string[]; model: string }
// A bot on a local model: no channel, its messages are typed into it and hooks say when it is done.
const CONFIG = process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME!, '.claude')
const model = process.env.ANTHROPIC_MODEL ?? script.model
/** The bot's own hooks, as Claude Code runs them. */
async function hook(event: string, data: object) {
  let groups: { hooks: { command: string }[] }[] = []
  try { groups = JSON.parse(readFileSync(join(CONFIG, 'settings.json'), 'utf8')).hooks?.[event] ?? [] } catch { /* none */ }
  for (const h of groups.flatMap(g => g.hooks)) {
    const p = Bun.spawn(['/bin/sh', '-c', h.command], { cwd, stdin: new Blob([JSON.stringify({ hook_event_name: event, session_id: sid, transcript_path: tfile, cwd, ...data })]), stdout: 'ignore', stderr: Bun.file(join(D, 'run', `hook-${bot}.log`)) })
    await p.exited
  }
}
const sleep = (n: number) => new Promise(r => setTimeout(r, n))

// ---- transcript
const sid = randomUUID()
const tdir = join(CONFIG, 'projects', escapeCwd(cwd)); mkdirSync(tdir, { recursive: true })
const tfile = join(tdir, sid + '.jsonl')
const rec = (o: object) => appendFileSync(tfile, JSON.stringify({ sessionId: sid, timestamp: new Date().toISOString(), cwd, ...o }) + '\n')
const usage = () => ({ input_tokens: 40, output_tokens: 180 + Math.floor(Math.random() * 200), cache_read_input_tokens: 30000 + Math.floor(Math.random() * 9000), cache_creation_input_tokens: 900 })
const asst = (content: object[]) => rec({ type: 'assistant', requestId: 'req_' + randomBytes(6).toString('hex'), message: { id: 'msg_' + randomBytes(8).toString('hex'), role: 'assistant', model, content, usage: usage() } })

// ---- screen
const out: string[] = [...script.history]
let input = '', busy = '', pastes = 0
const W = () => process.stdout.columns || 96, H = () => process.stdout.rows || 28
function wrap(s: string): string[] {
  const w = W() - 2, r: string[] = []
  for (const l of s.split('\n')) {
    const ind = /^\s*/.exec(l)![0]
    let cur = ind
    for (const word of l.trim().split(' ')) {
      if ((cur + ' ' + word).length > w && cur.trim()) { r.push(cur); cur = ind + '  ' + word } else cur = cur.trim() === '' ? cur + word : cur + ' ' + word
    }
    r.push(cur)
  }
  return r
}
function draw() {
  const w = W(), h = H()
  const head = [` ✻ ${bot}`, `   ~/bots/${bot}`, '']
  const foot = [busy ? ` ✻ ${busy}` : '', '─'.repeat(w - 1), `❯ ${shown().slice(-(w - 4))}`, '─'.repeat(w - 1), '  demo: made-up agent, scripted replies']
  let body = out.flatMap(wrap)
  const room = h - foot.length
  let all = [...head, ...body]
  if (all.length > room) all = all.slice(all.length - room)
  while (all.length < room) all.push('')
  process.stdout.write('\x1b[?25l\x1b[H' + [...all, ...foot].slice(0, h).map(l => l + '\x1b[K').join('\r\n'))
}
/** A paste of several lines is a marker, as in Claude Code. */
const shown = () => { const n = input.split('\n').length - 1; return n ? `[Pasted text #${pastes} +${n} lines]` : input }
const print = (...l: string[]) => { out.push(...l); if (out.length > 300) out.splice(0, out.length - 300); draw() }

// ---- MCP clients (real channel servers)
type Srv = { name: string; call: (tool: string, args: object) => Promise<any> }
const servers: Record<string, Srv> = {}
function startServer(name: string, spec: { command: string; args: string[] }) {
  const p = Bun.spawn([spec.command, ...spec.args], { cwd, stdin: 'pipe', stdout: 'pipe', stderr: Bun.file(join(D, 'run', `mcp-${bot}-${name}.log`)), env: { ...process.env, BOT_NAME: bot } })
  let id = 0; const pend = new Map<number, (v: any) => void>()
  const send = (o: object) => { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n'); p.stdin.flush() }
  const req = (method: string, params: object) => new Promise<any>(r => { const i = ++id; pend.set(i, r); send({ id: i, method, params }) })
  servers[name] = { name, call: (tool, args) => req('tools/call', { name: tool, arguments: args }) }
  void (async () => {
    let buf = ''
    for await (const c of p.stdout as any) {
      buf += Buffer.from(c).toString()
      let n; while ((n = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, n); buf = buf.slice(n + 1); if (!l.trim()) continue
        const m = JSON.parse(l)
        if (m.id && pend.has(m.id)) { pend.get(m.id)!(m.result ?? m.error); pend.delete(m.id) }
        else if (m.method === 'notifications/claude/channel') queue.push({ src: name, text: m.params.content, meta: m.params.meta })
      }
    }
  })()
  void req('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'demo', version: '1' } }).then(() => send({ method: 'notifications/initialized' }))
}

// ---- turns
type Turn = { src: string; text: string; meta?: Record<string, string> }
const queue: Turn[] = []
async function turn(t: Turn) {
  if (t.meta?.kind === 'reaction') return
  const m = t.meta ?? {}
  const typed = t.src === 'tty' ? /^<channel source="web"[^>]*>\n([\s\S]*)\n<\/channel>$/.exec(t.text) : null
  const said = typed?.[1] ?? t.text, promptId = randomUUID()
  if (t.src === 'tty') await hook('UserPromptSubmit', { prompt: t.text, prompt_id: promptId })
  const label = t.src === 'web' || typed ? `← web · ${said}` : t.src === 'mail' ? `← mail · ${m.from}: ${t.text.replace(/\s+/g, ' ')}` : `❯ ${t.text}`
  print('', label.length > 400 ? label.slice(0, 400) + '…' : label)
  rec({ type: 'user', promptId, origin: { kind: 'human' }, message: { role: 'user', content: t.text } })
  const key = t.src === 'mail' ? `mail:${m.from}: ${t.text.replace(/\s+/g, ' ')}` : said
  const rule = script.rules.find(r => new RegExp(r.on, 'i').test(key))
  if (!rule) { // mail with nothing to add: no reply (no loops); a person gets a generic line
    if (t.src === 'mail' && m.from !== 'claude_dispatch' && m.from !== 'dashboard') { print('⏺ Noted. Nothing to add.'); asst([{ type: 'text', text: 'Noted.' }]); return }
  }
  busy = 'Working…'; draw(); await sleep(700)
  for (const s of rule?.steps ?? []) {
    const id = 'toolu_' + randomBytes(8).toString('hex')
    if (s.mail) {
      print(`⏺ mail - send_mail(to: "${s.mail.to}", subject: "${s.mail.subject}")`)
      asst([{ type: 'tool_use', id, name: 'mcp__mail__send_mail', input: { text: s.mail.subject, ...s.mail } }])
      await sleep(400); await servers['mail']?.call('send_mail', s.mail)
      print('  ⎿  delivered')
    } else {
      print(`⏺ ${s.tool}(${s.arg ?? ''})`)
      asst([{ type: 'tool_use', id, name: s.tool ?? 'Read', input: s.tool === 'Bash' ? { command: s.arg } : { file_path: s.arg, path: s.arg } }])
      await sleep(s.ms ?? 700)
      if (s.append) appendFileSync(join(cwd, s.append.file), s.append.text)
      print(`  ⎿  ${s.out ?? 'done'}`)
    }
    rec({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: s.out ?? 'ok', is_error: false }] } })
  }
  if (rule?.silent) { print('⏺ Noted. Nothing to add.'); asst([{ type: 'text', text: 'Noted.' }]); busy = ''; draw(); return }
  const say = rule?.say ?? 'Got it.'
  await sleep(600)
  if (t.src === 'web') {
    const id = 'toolu_' + randomBytes(8).toString('hex')
    asst([{ type: 'tool_use', id, name: 'mcp__web__reply', input: { text: say } }])
    await servers.web?.call('reply', { text: say, thread: m.thread })
    rec({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'sent' }] } })
    print(`⏺ web - reply(text: "${say.replace(/\s+/g, ' ')}")`)
  } else if (t.src === 'mail') {
    const id = 'toolu_' + randomBytes(8).toString('hex')
    asst([{ type: 'tool_use', id, name: 'mcp__mail__send_mail', input: { text: say } }])
    await servers['mail']?.call('send_mail', { to: m.from, subject: m.subject ? `Re: ${m.subject.replace(/^Re: /, '')}` : 'Re: your message', body: say, conversation_id: m.conversation_id, in_reply_to: m.id })
    rec({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'delivered' }] } })
    print(`⏺ mail - send_mail(to: "${m.from}", body: "${say.replace(/\s+/g, ' ')}")`)
  } else { asst([{ type: 'text', text: say }]); print(`⏺ ${say}`); await hook('Stop', { prompt_id: promptId, last_assistant_message: say }) }
  busy = ''; draw()
}
void (async () => { for (;;) { const t = queue.shift(); if (t) { try { await turn(t) } catch (e) { busy = ''; print('(demo error) ' + e) } } else await sleep(120) } })()

if (process.stdin.isTTY) process.stdin.setRawMode(true)
process.stdout.write('\x1b[?2004h\x1b[2J')
let paste = false
process.stdin.on('data', b => {
  let s = b.toString()
  while (s.length) {
    if (s.startsWith('\x1b[200~')) { paste = true; pastes++; s = s.slice(6); continue }
    if (s.startsWith('\x1b[201~')) { paste = false; s = s.slice(6); continue }
    const c = s[0]!; s = s.slice(1)
    if (c === '\x03') process.exit(0)
    if (c === '\x1b') { s = s.replace(/^\[[0-9;]*[A-Za-z~]/, ''); continue }
    if ((c === '\r' || c === '\n') && !paste) { const t = input.trim(); input = ''; if (t) queue.push({ src: 'tty', text: t }); continue }
    if (c === '\x7f') { input = input.slice(0, -1); continue }
    input += c === '\r' ? '\n' : c
  }
  draw()
})
process.stdout.on('resize', draw)
draw()
const chans = argv.filter(a => /^server:/.test(a)).map(a => a.slice(7))
try {
  const mcp = JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers
  for (const c of argv.includes('--mcp-config') ? Object.keys(mcp) : chans) if (mcp[c]) startServer(c, mcp[c])
} catch {}
// one opening turn so the live model shows
asst([{ type: 'text', text: 'ready' }])
