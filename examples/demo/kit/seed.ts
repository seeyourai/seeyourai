// examples/demo/seed -> sandbox. Every date is "ago", so a re-seed always looks fresh;
// the random seed is fixed, so it always looks the same.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { COPY, HOME, REPO, ROOT, sh, demoEnv } from './env.ts'
import { copyFolderSync } from '../../../src/lib/bot/copy-folder.ts'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'

const SEED = join(REPO, 'examples/demo/seed')
const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T
const put = (p: string, s: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }
const UNIT: Record<string, number> = { d: 86400e3, h: 3600e3, m: 60e3, s: 1e3 }
/** "2h4m" -> milliseconds */
export const ago = (s: string): number => [...s.matchAll(/(\d+)([dhms])/g)].reduce((n, m) => n + Number(m[1]) * UNIT[m[2]!]!, 0)

export interface BotSeed { emoji: string; model: string; effort: string; load: number; running: boolean; sample?: boolean; commits: { ago: string; message?: string; file?: string; append?: string }[] }
export const botNames = (): string[] => readdirSync(join(SEED, 'bots')).filter(n => existsSync(join(SEED, 'bots', n, 'bot.json'))).sort()
export const botSeed = (n: string): BotSeed => json(join(SEED, 'bots', n, 'bot.json'))

/** What a bot that is made during a shot answers: seed/new/<name>.json. */
export function seedAnswers(): void {
  for (const f of readdirSync(join(SEED, 'new'))) put(join(ROOT, 'scripts', f), readFileSync(join(SEED, 'new', f), 'utf8'))
}

export async function seed(): Promise<void> {
  const now = Date.now()
  const usage = json<{ randomSeed: number; days: number; callsPerDay: [number, number]; failRate: number; tools: Record<string, string[]> }>(join(SEED, 'usage.json'))
  let r = usage.randomSeed
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('')
  const iso = (t: number) => new Date(t).toISOString()
  // Local to the demo's own time zone (a log line has no zone of its own).
  const tz = demoEnv().TZ!
  const stamp = (t: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(t)

  for (const name of botNames()) {
    const b = botSeed(name), src = join(SEED, 'bots', name), dir = join(ROOT, 'bots', name)
    // Links copied as they are: `.claude/skills -> ../.agents/skills` must point into the copy.
    if (b.sample) copyFolderSync(join(REPO, 'examples', 'bots', name), dir)
    if (existsSync(join(src, 'brain'))) copyFolderSync(join(src, 'brain'), dir)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    put(join(ROOT, 'scripts', `${name}.json`), JSON.stringify({ ...json<object>(join(src, 'script.json')), model: b.model }))
    put(join(dir, '.gitignore'), '.watchdog/\n')
    put(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'bun', args: [join(COPY, 'channels/web/server.ts')] } } }, null, 2) + '\n')
    put(join(HOME, 'bots', `${name}.env`), `BOT_NAME=${name}\nBOT_EMOJI=${b.emoji}\nBOT_DIR=${dir}\nTMUX_SESSION=${name}\nBOT_CMD="claude --permission-mode auto --effort ${b.effort} --dangerously-load-development-channels server:web"\n`)
    await sh(['seeyourai', 'mail', 'setup', name])

    // git history, pushed to a local bare repo
    const remote = join(ROOT, 'remotes', `${name}.git`)
    await sh(['git', 'init', '-q', '--bare', remote])
    await sh(['git', 'init', '-q'], { cwd: dir })
    await sh(['git', 'remote', 'add', 'origin', remote], { cwd: dir })
    const log: [number, string][] = []
    for (const c of b.commits) {
      const t = now - ago(c.ago)
      if (c.file) appendFileSync(join(dir, c.file), c.append ?? '')
      await sh(['git', 'add', '-A'], { cwd: dir })
      await sh(['git', 'commit', '-q', '-m', c.message ?? `${name}: autosync ${stamp(t)}`], { cwd: dir, env: demoEnv({ GIT_AUTHOR_DATE: iso(t), GIT_COMMITTER_DATE: iso(t), GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name }) })
      if (c.file) log.push([t + 2000, 'push ok'])
    }
    await sh(['git', 'push', '-q', '-u', 'origin', 'main'], { cwd: dir })
    await sh(['git', 'config', 'user.name', name], { cwd: dir })
    if (b.running) log.push([now - ago('21h30m'), `started session '${name}'`])
    for (let h = 22; h > 0.3; h -= 1.5 + rnd() * 3.5) log.push([now - h * 3600e3, 'push ok'])
    put(join(dir, '.watchdog/harness.log'), log.sort((a, z) => a[0] - z[0]).map(([t, s]) => `[${stamp(t)}] ${s}\n`).join(''))

    // the voice/chat thread
    if (existsSync(join(src, 'voice.json'))) {
      const rows = json<{ who: 'me' | 'bot'; ago: string; text: string }[]>(join(src, 'voice.json'))
      put(join(HOME, 'channels', name, 'web/threads/voice.jsonl'), rows.map(m => JSON.stringify({ direction: m.who === 'me' ? 'in' : 'out', text: m.text, ts: iso(now - ago(m.ago)), id: hex(8) }) + '\n').join(''))
      // already read, so the bot does not answer its history
      put(join(HOME, 'channels', name, 'web/.server-state.json'), JSON.stringify({ processed: { voice: rows.length } }))
    }

    // Claude Code transcripts: what usage, cost and insights are read from
    const tdir = join(ROOT, '.claude/projects', escapeCwd(dir))
    mkdirSync(tdir, { recursive: true })
    const tools = Object.entries(usage.tools)
    for (let day = usage.days - 1; day >= 0; day--) {
      const sid = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`
      const [lo, hi] = usage.callsPerDay
      const n = Math.max(2, Math.round((lo + rnd() * (hi - lo)) * b.load * (day % 7 === 3 ? 1.5 : 1)))
      let out = ''
      for (let i = 0; i < n; i++) {
        const t = now - day * 86400e3 - ((i + rnd()) / n) * 9 * 3600e3 - 5 * 60e3
        const [tool, args] = tools[Math.floor(rnd() * tools.length)]!
        const arg = args[Math.floor(rnd() * args.length)]!, id = `toolu_${hex(16)}`
        const input = tool === 'Bash' ? { command: arg } : tool === 'Grep' ? { pattern: arg } : tool === 'WebFetch' ? { url: arg } : tool.startsWith('mcp') ? { text: arg } : { file_path: arg }
        out += JSON.stringify({ type: 'assistant', sessionId: sid, timestamp: iso(t), requestId: `req_${hex(12)}`, message: { id: `msg_${hex(16)}`, role: 'assistant', model: b.model, content: [{ type: 'tool_use', id, name: tool, input }], usage: { input_tokens: 60, output_tokens: 250 + Math.floor(rnd() * 700), cache_read_input_tokens: 25000 + Math.floor(rnd() * 70000), cache_creation_input_tokens: 800 + Math.floor(rnd() * 3000) } } }) + '\n'
        out += JSON.stringify({ type: 'user', sessionId: sid, timestamp: iso(t + 300 + rnd() * 4000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: rnd() < usage.failRate }] } }) + '\n'
      }
      writeFileSync(join(tdir, `${sid}.jsonl`), out)
    }
  }

  // bot-to-bot mail; a stopped bot has not read its own yet
  const threads: Record<string, string> = {}
  for (const m of json<{ from: string; to: string; subject: string; body: string; ago: string }[]>(join(SEED, 'mail.json'))) {
    const id = hex(16), key = [m.from, m.to].sort().join() + m.subject.replace(/^Re: /, '')
    const conversation_id = (threads[key] ??= hex(8))
    for (const who of [m.from, m.to]) for (const box of ['inbox', 'seen']) mkdirSync(join(HOME, 'mail', who, box), { recursive: true })
    const read = !botNames().includes(m.to) || botSeed(m.to).running
    put(join(HOME, 'mail', m.to, read ? 'seen' : 'inbox', `${id}.json`), JSON.stringify({ from: m.from, to: m.to, subject: m.subject, body: m.body, text: m.body, id, ts: iso(now - ago(m.ago)), hops: 1, conversation_id }))
  }
}
