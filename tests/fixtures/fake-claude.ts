// Stands in for Claude Code in a tmux pane: draws its input box, honours
// bracketed paste, and runs the REAL web channel server as its MCP child. No
// model anywhere. $FAKE_DIR is the test's window into it:
//   started.json     argv + environment, written at launch
//   submitted.jsonl  one JSON string per submitted prompt
//   dialog           while this file exists a permission dialog is up instead
//   keys             whatever was typed while the dialog was up
//   draft            text sitting unsent in the box
//   slow             milliseconds a paste takes to show up
//   pastes           one line per paste: `arrived` when its end came in, `landed` when it shows
//   on-paste         once, when a paste arrives: `dialog` opens one, `lose` drops the
//                    paste, other text is typed behind it
//   empty            once: someone empties the box
//   on-enter         once, instead of submitting: `swallow` ignores the Enter,
//                    `typed` too, and someone types on,
//                    `dialog` submits, but a dialog opens before the box is redrawn
//   plain            nothing on the screen looks like a dialog
//   turn-ms          how long a turn takes (default 50), once its hooks are set up; several,
//                    space-separated, are one per turn, and the last is for the rest
//   turn             once, what becomes of it: `interrupt` (Esc), `fail` (API error), `empty`
//   turns.jsonl      per turn, the prompts folded into it: like Claude Code, those
//                    submitted during one open the next together
//   $CLAUDE_CONFIG_DIR/projects/p/s.jsonl  like Claude Code's: every prompt it took
//   mcp.jsonl        everything the channel server sent us (stderr: mcp.err)
//   mcp.pids         its process, per line: it outlives its parent unless told
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.FAKE_DIR!
const f = (n: string) => join(dir, n)
writeFileSync(f('started.json'), JSON.stringify({ argv: process.argv.slice(2), env: process.env }))

const once = (n: string) => {
  if (!existsSync(f(n))) return ''
  const v = readFileSync(f(n), 'utf8')
  unlinkSync(f(n))
  return v
}
// Turns, for a config dir with hooks in it: what they are given, and a transcript.
const hooks = (() => {
  try {
    return JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR!, 'settings.json'), 'utf8')).hooks as Record<string, { hooks: { command: string }[] }[]>
  } catch {
    return undefined
  }
})()
const transcript = f('transcript.jsonl')
const record = (o: object) => appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), isSidechain: false, ...o }) + '\n')
function session(prompt: string) {
  if (!process.env.CLAUDE_CONFIG_DIR) return
  const d = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'p')
  mkdirSync(d, { recursive: true })
  appendFileSync(join(d, 's.jsonl'), JSON.stringify({ type: 'user', message: { role: 'user', content: prompt }, timestamp: new Date().toISOString() }) + '\n')
}
let queue: string[] = []
let turning = 0
let turns = 0
async function hook(event: string, input: object) {
  for (const g of hooks?.[event] ?? []) for (const h of g.hooks) {
    await Bun.spawn(['sh', '-c', h.command], { stdin: new Blob([JSON.stringify({ hook_event_name: event, transcript_path: transcript, ...input })]), stdout: 'ignore', stderr: 'ignore' }).exited
  }
}
async function turn() {
  if (turning || !queue.length) return
  turning = Date.now()
  const prompts = queue
  queue = []
  const id = `p${++turns}`
  appendFileSync(f('turns.jsonl'), JSON.stringify(prompts) + '\n')
  prompts.forEach((content, i) => record({ type: 'user', message: { role: 'user', content }, promptId: i === prompts.length - 1 ? id : `${id}-${i}`, origin: { kind: 'human' }, promptSource: 'typed' }))
  for (const prompt of prompts) await hook('UserPromptSubmit', { prompt })
  const ms = existsSync(f('turn-ms')) ? readFileSync(f('turn-ms'), 'utf8').trim().split(/\s+/).map(Number) : [50]
  await Bun.sleep(ms[Math.min(turns, ms.length) - 1]!)
  const what = once('turn')
  if (what === 'interrupt') record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
  else if (what === 'fail') await hook('StopFailure', { prompt_id: id, error: 'server_error' })
  else {
    const text = what === 'empty' ? '' : `answer to ${prompts.map(p => / id="([^"]*)"/.exec(p)?.[1] ?? 'a schedule').join('+')}`
    record({ type: 'assistant', message: { id: `msg${turns}`, role: 'assistant', content: [{ type: 'text', text }] } })
    await hook('Stop', { prompt_id: id, last_assistant_message: text })
  }
  turning = 0
  void turn()
}
let box = ''
let submitted = ''
let last = ''
const rule = '─'.repeat(60)
function draw() {
  if (once('empty')) box = ''
  let screen: string
  if (existsSync(f('dialog'))) {
    screen = `${rule}\r\n Bash command\r\n\r\n touch /tmp/x\r\n\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n Esc to cancel · Tab to amend`
  } else {
    const shown = existsSync(f('draft')) ? readFileSync(f('draft'), 'utf8') : box.length > 800 || box.split('\n').length > 3 ? `[Pasted text #1 +${box.split('\n').length - 1} lines]` : box.replaceAll('\n', '\r\n  ')
    // Model prose that looks like a dialog must not count as one.
    screen = `⏺ ${existsSync(f('plain')) ? 'Hello.' : 'Do you want to proceed?'}\r\n${submitted}\r\n${turning ? `✻ Working… (${Math.floor((Date.now() - turning) / 100)})` : ''}\r\n${rule}\r\n❯ ${shown}\x1b[7m \x1b[0m\r\n${rule}\r\n  ? for shortcuts`
  }
  if (screen === last) return
  last = screen
  process.stdout.write(`\x1b[2J\x1b[H${screen}`)
}

process.stdin.setRawMode(true)
// Decode as a stream: a character split across two reads must not become two broken ones (a
// 4-byte emoji at a read boundary did, on GitHub's Linux runner). Claude Code decodes this way too.
process.stdin.setEncoding('utf8')
process.stdout.write('\x1b[?2004h')
let buf = ''
let pasting = false
let pasted = ''
process.stdin.on('data', d => {
  buf += d
  for (;;) {
    if (existsSync(f('dialog'))) {
      if (buf) appendFileSync(f('keys'), buf)
      buf = ''
      break
    }
    const tag = pasting ? '\x1b[201~' : '\x1b[200~'
    const at = buf.indexOf(tag)
    const head = at < 0 ? buf : buf.slice(0, at)
    if (pasting) {
      // Keep a possible split end tag for the next chunk.
      const keep = at < 0 ? Math.max(0, head.length - 6) : head.length
      pasted += head.slice(0, keep).replace(/\r/g, '\n')
      if (at < 0) { buf = buf.slice(keep); break }
      const [text, then] = [pasted, once('on-paste')]
      pasted = ''
      appendFileSync(f('pastes'), 'arrived\n')
      const land = () => {
        if (then !== 'lose') box += text + (then === 'dialog' ? '' : then)
        appendFileSync(f('pastes'), 'landed\n')
      }
      if (then === 'dialog') writeFileSync(f('dialog'), '')
      if (existsSync(f('slow'))) setTimeout(land, Number(readFileSync(f('slow'), 'utf8')))
      else land()
    } else {
      for (const ch of head) {
        if (ch !== '\r') box += ch
        else if (box) {
          const what = once('on-enter')
          if (what === 'swallow') continue
          if (what === 'typed') { box += ' wait'; continue }
          if (what === 'dialog') writeFileSync(f('dialog'), '')
          appendFileSync(f('submitted.jsonl'), JSON.stringify(box) + '\n')
          session(box)
          if (hooks) { queue.push(box); void turn() }
          submitted = `❯ ${box.split('\n')[0]!.slice(0, 40)}`
          box = ''
        }
      }
      if (at < 0) { buf = ''; break }
    }
    buf = buf.slice(at + tag.length)
    pasting = !pasting
  }
  draw()
})

const mcp = Bun.spawn(['bun', join(import.meta.dir, '..', '..', 'channels', 'web', 'server.ts')], {
  stdin: 'pipe', stdout: Bun.file(f('mcp.jsonl')), stderr: openSync(f('mcp.err'), 'a'),
})
appendFileSync(f('mcp.pids'), `${mcp.pid}\n`)
process.on('exit', () => mcp.kill())
for (const s of ['SIGHUP', 'SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit())
const send = (o: unknown) => { mcp.stdin.write(JSON.stringify(o) + '\n'); mcp.stdin.flush() }
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake', version: '0' } } })
send({ jsonrpc: '2.0', method: 'notifications/initialized' })
send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
draw()
setInterval(draw, 30)
