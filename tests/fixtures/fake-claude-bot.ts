// Stands in for Claude Code when a bot is started: draws its input box and runs the
// servers of ./.mcp.json. A file `fake-mode` in its folder makes it something else:
//   bypass   the bypass-permissions warning, forever
//   login    the login picker
//   nomcp    the box, without any server
//   exit     exits at once
//   quiet    draws nothing (a test that launches it in its own terminal)
// With $FAKE_CLAUDE_CACHE set it writes Claude Code's MCP log there, for each `server:` channel
// in its arguments (src/lib/claude/mcp-logs.ts), never in the real cache. What the log says is
// the file `fake-channels`: `registered`, or a reason it skipped them (`policy`, `session`,
// `disabled`); no file, no word on channels at all. Other files in its folder:
//   fake-drain     like a channel server that pushed into the void: the web channel reads on,
//                  and the inbox goes to seen/. Done before the MCP log is written, so whoever
//                  has read that log knows it is done.
//   fake-exit-on   exits once a file has a text in it past an offset: three lines, the file, the
//                  offset, the text (an empty text: at once). A test waits on what the watchdog
//                  logs about the launch, never on a timer.
//   fake-env.json  written at start (with $FAKE_CLAUDE_CACHE): its environment
//   fake-input     takes a paste: its box shows it as Claude Code shows a long one, and Enter
//                  empties the box and appends the text to fake-input.log
//   fake-mcp-log   finishes each server's MCP handshake and appends what the server writes
//                  to fake-mcp-<name>.log: a channel's notifications show there
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../src/lib/core/transcript.ts'

if (process.argv.includes('--version')) {
  console.log('0.0.0 (fake)')
  process.exit(0)
}
const mode = existsSync('fake-mode') ? readFileSync('fake-mode', 'utf8').trim() : ''
if (mode === 'exit') process.exit(3)

const REASONS: Record<string, string> = {
  policy: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)',
  disabled: 'channels feature is not currently available',
  session: 'server web not in --channels list for this session',
}
if (existsSync('fake-drain')) {
  const { SEEYOURAI_HOME: home, BOT_NAME: bot, BOT_MAIL_DIR: mail } = process.env
  writeFileSync(join(home!, 'channels', bot!, 'web', '.server-state.json'), JSON.stringify({ processed: { main: 99 } }))
  const inbox = join(mail!, bot!, 'inbox')
  mkdirSync(join(mail!, bot!, 'seen'), { recursive: true })
  for (const f of readdirSync(inbox)) renameSync(join(inbox, f), join(mail!, bot!, 'seen', f.replace(/^\d+-/, '')))
}
if (process.env.FAKE_CLAUDE_CACHE) {
  writeFileSync('fake-env.json', JSON.stringify(process.env))
  const argv = process.argv.slice(2)
  const servers = argv.filter(a => a.startsWith('server:')).map(a => a.slice('server:'.length))
  const outcome = existsSync('fake-channels') ? readFileSync('fake-channels', 'utf8').trim() : ''
  const started = new Date().toISOString().replace(/[:.]/g, '-')
  const slug = escapeCwd(process.cwd())
  for (const server of servers) {
    const dir = join(process.env.FAKE_CLAUDE_CACHE, slug, `mcp-logs-${server}`)
    mkdirSync(dir, { recursive: true })
    const line = (debug: string) => JSON.stringify({ debug, timestamp: new Date().toISOString(), sessionId: 'fake', cwd: process.cwd() })
    const lines = [line('Starting connection with timeout of 30000ms')]
    if (outcome === 'registered') lines.push(line('Channel notifications registered'))
    else if (outcome) lines.push(line(`Channel notifications skipped: ${REASONS[outcome] ?? outcome}`))
    writeFileSync(join(dir, `${started}.jsonl`), lines.join('\n') + '\n')
  }
}
if (existsSync('fake-exit-on')) {
  const [file = '', from = '0', text = ''] = readFileSync('fake-exit-on', 'utf8').split('\n')
  const look = () => {
    if (!text || (existsSync(file) && readFileSync(file).subarray(Number(from)).toString().includes(text))) process.exit(0)
  }
  look()
  setInterval(look, 10)
}
const rule = '─'.repeat(60)
const screens: Record<string, string> = {
  bypass: `${rule}\r\n WARNING: Claude Code running in Bypass Permissions mode\r\n\r\n In Bypass Permissions mode, Claude Code will not ask for your approval before\r\n running potentially dangerous commands.\r\n\r\n ❯ 1. No, exit\r\n   2. Yes, I accept\r\n\r\n Enter to confirm · Esc to cancel`,
  login: ' Select login method:\r\n\r\n ❯ 1. Claude account with subscription\r\n   2. Anthropic Console account',
}
let pasted = ''
const box = () => pasted && `[Pasted text #1 +${pasted.split('\n').length - 1} lines]`
const draw = () => mode !== 'quiet' && process.stdout.write(`\x1b[2J\x1b[H${screens[mode] ?? `⏺ Hello.\r\n\r\n${rule}\r\n❯ ${box()}\x1b[7m \x1b[0m\r\n${rule}\r\n  ? for shortcuts`}`)
if (process.stdin.isTTY) process.stdin.setRawMode(true)
process.stdin.resume()
if (existsSync('fake-input')) {
  process.stdout.write('\x1b[?2004h') // without this tmux pastes with no marks around the text
  let typed = ''
  process.stdin.setEncoding('utf8').on('data', chunk => {
    typed += chunk
    for (;;) {
      const paste = /^\x1b\[200~([\s\S]*?)\x1b\[201~/.exec(typed)
      // Not all here yet: the start of a paste, or a paste without its end.
      if (!typed || (!paste && ('\x1b[200~'.startsWith(typed) || typed.startsWith('\x1b[200~')))) break
      if (paste) pasted += paste[1]!.replace(/\r/g, '\n')
      else if (typed[0] === '\r' && pasted) {
        appendFileSync('fake-input.log', pasted + '\n')
        pasted = ''
      }
      typed = typed.slice(paste?.[0].length ?? 1)
      draw()
    }
  })
}
draw()
setInterval(draw, 2000)

if (!screens[mode] && mode !== 'nomcp' && existsSync('.mcp.json')) {
  const servers = JSON.parse(readFileSync('.mcp.json', 'utf8')).mcpServers as Record<string, { command: string; args?: string[] }>
  const log = existsSync('fake-mcp-log')
  for (const [name, s] of Object.entries(servers)) {
    const p = Bun.spawn([s.command, ...(s.args ?? [])], { stdin: 'pipe', stdout: log ? 'pipe' : 'ignore', stderr: 'ignore' })
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake', version: '0' } } }) + '\n')
    if (log) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    p.stdin.flush()
    if (log && p.stdout instanceof ReadableStream) {
      const file = `fake-mcp-${name}.log`
      void (async () => {
        for await (const chunk of p.stdout as ReadableStream<Uint8Array>) appendFileSync(file, chunk)
      })()
    }
    process.on('exit', () => p.kill())
  }
}
for (const s of ['SIGHUP', 'SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit())
