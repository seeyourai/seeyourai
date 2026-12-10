// A throwaway seeyourai home full of made-up bots, for the dashboard pictures. It is built from
// the same seed as the demo recordings (examples/demo/seed), so the stills, the clips and the film
// show the same five bots. Only files are written: no CLI, no git, no tmux, nothing started.
// Every date is "ago" from the fixed NOW and every random number comes from one seed, so the
// home is the same on every run. It runs in the stage's own process (stages/demo.ts).

import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { copyFolderSync } from '../../../src/lib/bot/copy-folder.ts'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { ago } from './clock.ts'

/** What a failed call of each tool says, in the example transcripts. */
const FAILURES: Record<string, string> = {
  Bash: 'Exit code 1: command not found',
  Read: 'File does not exist',
  Grep: 'Search timed out',
  Edit: 'The text to replace was not found in the file',
  WebFetch: 'Request failed with status 503',
}

export const REPO = resolve(import.meta.dir, '../../..')
const SEED = join(REPO, 'examples/demo/seed')

export interface BotSeed {
  emoji: string
  model: string
  effort: string
  /** How busy it is, relative to the others: scales its tool calls (and so its cost). */
  load: number
  running: boolean
  /** Starts from examples/bots/<name> of this repo. */
  sample?: boolean
  commits: { ago: string; file?: string }[]
}

/** What the builder made: where things are, for the dashboard's process. */
export interface ExampleHome {
  root: string
  /** SEEYOURAI_HOME */
  home: string
  botsDir: string
  /** A stand-in for the seeyourai checkout: the bots' .mcp.json point into it. */
  harnessDir: string
  /** Claude Code's transcripts, where usage, cost and insights are read from. */
  projects: string
  bots: { name: string; seed: BotSeed; dir: string }[]
}

const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T
const put = (p: string, s: string) => {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, s)
}

export const seedBotNames = (): string[] =>
  readdirSync(join(SEED, 'bots')).filter(n => existsSync(join(SEED, 'bots', n, 'bot.json'))).sort()

/** Make the example home in `root`, a fresh folder of its own (lib/stage.ts makes it). */
export function buildExampleHome(root: string, now: number): ExampleHome {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  const harnessDir = join(root, 'seeyourai')
  const projects = join(root, '.claude', 'projects')
  for (const d of [botsDir, projects, join(harnessDir, 'channels/web'), join(harnessDir, 'channels/mail')]) mkdirSync(d, { recursive: true })
  for (const c of ['web', 'mail']) writeFileSync(join(harnessDir, 'channels', c, 'server.ts'), '')
  // Under the test sandbox the harness reads transcripts from here.
  symlinkSync(projects, join(home, 'claude-projects'))

  const usage = json<{ randomSeed: number; days: number; callsPerDay: [number, number]; failRate: number; tools: Record<string, string[]> }>(join(SEED, 'usage.json'))
  let r = usage.randomSeed
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('')
  const iso = (t: number) => new Date(t).toISOString()
  // A log line has no zone of its own: written in UTC, the zone the pictures are shown in.
  const stamp = (t: number) => iso(t).slice(0, 19).replace('T', ' ')

  const bots: ExampleHome['bots'] = []
  for (const name of seedBotNames()) {
    const seed = json<BotSeed>(join(SEED, 'bots', name, 'bot.json'))
    const src = join(SEED, 'bots', name)
    const dir = join(root, 'bots', name)
    bots.push({ name, seed, dir })

    if (seed.sample) copyFolderSync(join(REPO, 'examples', 'bots', name), dir)
    if (existsSync(join(src, 'brain'))) copyFolderSync(join(src, 'brain'), dir)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    const server = (c: string) => ({ command: 'bun', args: [join(harnessDir, 'channels', c, 'server.ts')] })
    put(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: server('web'), mail: server('mail') } }, null, 2) + '\n')
    put(join(botsDir, `${name}.env`), [
      `BOT_NAME=${name}`, `BOT_EMOJI=${seed.emoji}`, `BOT_DIR=${dir}`, `TMUX_SESSION=${name}`,
      `BOT_CMD="claude --permission-mode auto --effort ${seed.effort} --dangerously-load-development-channels server:web server:mail"`, '',
    ].join('\n'))
    for (const box of ['inbox', 'seen']) mkdirSync(join(home, 'mail', name, box), { recursive: true })

    // The watchdog's log: what the Activity page lists as "system".
    const log: [number, string][] = []
    for (const c of seed.commits) if (c.file) log.push([now - ago(c.ago) + 2000, 'push ok'])
    if (seed.running) log.push([now - ago('21h30m'), `started session '${name}'`])
    for (let h = 22; h > 0.3; h -= 1.5 + rnd() * 3.5) log.push([now - h * 3600e3, 'push ok'])
    put(join(dir, '.watchdog/harness.log'), log.sort((a, z) => a[0] - z[0]).map(([t, s]) => `[${stamp(t)}] ${s}\n`).join(''))

    // The chat thread the Talk page shows.
    if (existsSync(join(src, 'voice.json'))) {
      const rows = json<{ who: 'me' | 'bot'; ago: string; text: string }[]>(join(src, 'voice.json'))
      put(join(home, 'channels', name, 'web/threads/voice.jsonl'), rows.map(m => JSON.stringify({ direction: m.who === 'me' ? 'in' : 'out', text: m.text, ts: iso(now - ago(m.ago)), id: hex(8) }) + '\n').join(''))
      put(join(home, 'channels', name, 'web/.server-state.json'), JSON.stringify({ processed: { voice: rows.length } }))
    }

    // Claude Code transcripts, one session a day: tool calls with token counts.
    const tdir = join(projects, escapeCwd(dir))
    mkdirSync(tdir, { recursive: true })
    const tools = Object.entries(usage.tools)
    for (let day = usage.days - 1; day >= 0; day--) {
      const sid = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`
      const [lo, hi] = usage.callsPerDay
      const n = Math.max(2, Math.round((lo + rnd() * (hi - lo)) * seed.load * (day % 7 === 3 ? 1.5 : 1)))
      let out = ''
      for (let i = 0; i < n; i++) {
        const t = now - day * 86400e3 - ((i + rnd()) / n) * 9 * 3600e3 - 5 * 60e3
        const [tool, args] = tools[Math.floor(rnd() * tools.length)]!
        const arg = args[Math.floor(rnd() * args.length)]!
        const id = `toolu_${hex(16)}`
        const input = tool === 'Bash' ? { command: arg } : tool === 'Grep' ? { pattern: arg } : tool === 'WebFetch' ? { url: arg } : tool.startsWith('mcp') ? { text: arg } : { file_path: arg }
        out += JSON.stringify({
          type: 'assistant', sessionId: sid, timestamp: iso(t), requestId: `req_${hex(12)}`,
          message: {
            id: `msg_${hex(16)}`, role: 'assistant', model: seed.model, content: [{ type: 'tool_use', id, name: tool, input }],
            usage: { input_tokens: 60, output_tokens: 250 + Math.floor(rnd() * 700), cache_read_input_tokens: 25000 + Math.floor(rnd() * 70000), cache_creation_input_tokens: 800 + Math.floor(rnd() * 3000) },
          },
        }) + '\n'
        // The newest call of one agent today always fails, so Activity has one to show.
        const failed = rnd() < usage.failRate || (day === 0 && i === 0 && name === 'gardenbot')
        const why = FAILURES[tool] ?? 'Timed out waiting for the server'
        out += JSON.stringify({ type: 'user', sessionId: sid, timestamp: iso(t + 300 + rnd() * 4000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: failed ? why : 'ok', is_error: failed }] } }) + '\n'
      }
      writeFileSync(join(tdir, `${sid}.jsonl`), out)
    }
  }

  // Bot-to-bot mail. A bot that is stopped has not read its own yet.
  const running = new Map(bots.map(b => [b.name, b.seed.running]))
  const threads: Record<string, string> = {}
  for (const m of json<{ from: string; to: string; subject: string; body: string; ago: string }[]>(join(SEED, 'mail.json'))) {
    const id = hex(16)
    const key = [m.from, m.to].sort().join() + m.subject.replace(/^Re: /, '')
    const conversation_id = (threads[key] ??= hex(8))
    for (const who of [m.from, m.to]) for (const box of ['inbox', 'seen']) mkdirSync(join(home, 'mail', who, box), { recursive: true })
    const read = running.get(m.to) ?? true
    put(join(home, 'mail', m.to, read ? 'seen' : 'inbox', `${id}.json`), JSON.stringify({ from: m.from, to: m.to, subject: m.subject, body: m.body, text: m.body, id, ts: iso(now - ago(m.ago)), hops: 1, conversation_id }))
  }

  return { root, home, botsDir, harnessDir, projects, bots }
}
