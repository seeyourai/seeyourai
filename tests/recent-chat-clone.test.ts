// A NEW CLONE STARTS WITH THE RECENT CHAT: `instance start --context-from web:<thread>` hands it the last
// messages of that thread as context/recent-chat.md, `--task` may be left out, a task may be up to 8000 characters
// (or come from --task-file), and a clone that names a file only this computer has stays on this computer.
// Invented threads (helperbot, Alex), temp homes, an injected clock and a fake tmux. `bun test` from the repo root only.

import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readTarGz } from '../src/link/package-tar.ts'
import { buildAgentPackage, JOB_TOOL_NAMES } from '../src/link/agent-package.ts'
import { localOnlyPaths } from '../src/instances/local-paths.ts'
import { NO_TASK_PROMPT, parseContextFrom, recentChatText, selectRecentChat, type ChatLine } from '../src/workers/recent-chat.ts'
import { RECENT_CHAT, RECENT_CHAT_PATH } from '../src/link/package-names.ts'
import { instanceHeader, TASK_MAX } from '../src/workers/instance.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { threadPath } from '../src/chat/store.ts'
import type { JobMail } from '../src/workers/job-mail.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'recent-chat-')); dirs.push(d); return d }

const NOW = Date.parse('2026-12-11T12:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const line = (min: number, text: string, direction: 'in' | 'out' = 'in', extra: object = {}): ChatLine & { id: string } => ({ id: `m${Math.round(min * 100)}`, direction, text, ts: ago(min), ...extra })

describe('choosing the messages', () => {
  const thread = [line(90, 'old talk'), line(25, 'Alex: plan the beds'), line(20, 'Here is a plan', 'out'), line(10, 'swap the basil', 'in'), line(5, 'done, basil moved', 'out')]

  test('only the last 30 minutes by default, oldest first', () => {
    expect(selectRecentChat(thread, { now: NOW }).map(m => m.text)).toEqual(['Alex: plan the beds', 'Here is a plan', 'swap the basil', 'done, basil moved'])
  })
  test('the count and the minutes both cut: whichever leaves fewer messages wins', () => {
    expect(selectRecentChat(thread, { now: NOW, messages: 2 }).map(m => m.text)).toEqual(['swap the basil', 'done, basil moved'])
    expect(selectRecentChat(thread, { now: NOW, minutes: 12 }).map(m => m.text)).toEqual(['swap the basil', 'done, basil moved'])
    expect(selectRecentChat(thread, { now: NOW, messages: 3, minutes: 100 }).map(m => m.text)).toEqual(['Here is a plan', 'swap the basil', 'done, basil moved'])
  })
  test('a clone\'s side talk and empty messages are left out', () => {
    const t = [line(5, 'note to the original', 'out', { side: 'to-original' }), line(4, '  ', 'in'), line(3, 'hello', 'in')]
    expect(selectRecentChat(t, { now: NOW }).map(m => m.text)).toEqual(['hello'])
  })
  test('nothing recent gives no file', () => {
    expect(recentChatText(selectRecentChat([line(300, 'long ago')], { now: NOW }), { thread: 'main' })).toBeNull()
  })
})

describe('the file', () => {
  test('time, who, text; attachments by name only; the owner is "you", the agent "agent", a member by name', () => {
    const r = recentChatText([
      line(9, 'look at this\n[attached image: /tmp/demo/plan-final.png | plan.png | 2048 bytes]', 'in'),
      line(8, 'got it', 'out'),
      line(7, 'hi from me', 'in', { person: 'Casey', role: 'member' }),
      line(6, '[attached file: /tmp/demo/notes.txt]', 'in'),
    ], { thread: 'main' })!
    expect(r.count).toBe(4)
    expect(r.text).toContain('- 2026-12-11 11:51Z you: look at this / [attached image: plan.png]')
    expect(r.text).toContain('2026-12-11 11:52Z agent: got it')
    expect(r.text).toContain('Casey: hi from me')
    expect(r.text).toContain('you: [attached file: notes.txt]')
    expect(r.text).not.toContain('/tmp/demo')
  })
  test('over 12 KB the oldest lines go first, and the file says so', () => {
    const many = Array.from({ length: 20 }, (_, i) => line(20 - i, `message ${i} ${'x'.repeat(1500)}`))
    const r = recentChatText(many, { thread: 'main' })!
    expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(RECENT_CHAT.maxBytes)
    expect(r.dropped).toBeGreaterThan(0)
    expect(r.text).toContain('message 19')
    expect(r.text).not.toContain('message 0 ')
    expect(r.text).toContain('left out to keep the file small')
  })
  test('--context-from takes web:<thread> only', () => {
    expect(parseContextFrom('web:main')).toEqual({ channel: 'web', thread: 'main' })
    expect(typeof parseContextFrom('main')).toBe('string')
    expect(parseContextFrom('telegram:1')).toContain('web threads only')
  })
})

describe('the header', () => {
  const i = { id: 'i-00000001', agent: 'helperbot', task: '', base: 'abc', address: 'helperbot+i-00000001' }
  test('no task: pick up the conversation, wait for the person, one short line', () => {
    const h = instanceHeader(i, undefined, undefined, '/demo/instances/i-00000001.context.md')
    expect(h).toContain(NO_TASK_PROMPT('/demo/instances/i-00000001.context.md'))
    expect(h).toContain('Read /demo/instances/i-00000001.context.md')
    expect(h).toContain('wait for the person\'s next message in your own thread')
    expect(h).toContain('one short line that you are ready')
    expect(h).not.toContain('Your task:')
  })
  test('a task and a context: both', () => {
    const h = instanceHeader({ ...i, task: 'finish the plan' }, undefined, undefined, '/demo/ctx.md')
    expect(h).toContain('Your task: finish the plan')
    expect(h).toContain('/demo/ctx.md')
  })
})

const BOT_CMD = 'claude --model opus'
async function fixture() {
  const home = await temp()
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const sessions = new Map<string, { cwd: string; command: string[] }>()
  const tmux: InstanceTmux = { has: async s => sessions.has(s), start: async (s, o) => { sessions.set(s, o); return true }, kill: async s => sessions.delete(s), type: async () => true }
  const mail: JobMail = { send: async () => {}, replies: async () => [] }
  let n = 0
  const svc = createInstanceService({
    home, tmux, mail, now: () => NOW, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, version: () => '2026.12.9',
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: BOT_CMD } : null),
    brainHead: async () => '3b18e42c0ffee',
  })
  const putThread = async (id: string, lines: (ChatLine & { id: string })[]) => {
    const p = threadPath(home, 'helperbot', id)
    await mkdir(join(p, '..'), { recursive: true })
    await writeFile(p, `${lines.map(l => JSON.stringify(l)).join('\n')}\n`)
  }
  return { home, agentDir, svc, sessions, putThread }
}

describe('instance start with a context', () => {
  test('the clone gets the recent chat as a file and is told where it is', async () => {
    const f = await fixture()
    await f.putThread('main', [line(40, 'too old'), line(10, 'Alex: can we plan the beds'), line(9, 'sure, three rows', 'out')])
    const r = await f.svc.start({ agent: 'helperbot', task: 'finish the plan', context: { from: 'web:main' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const file = join(f.home, 'instances', `${r.instance.id}.context.md`)
    const text = await readFile(file, 'utf8')
    expect(text).toContain('you: Alex: can we plan the beds')
    expect(text).toContain('agent: sure, three rows')
    expect(text).not.toContain('too old')
    expect(await readFile(join(f.home, 'instances', `${r.instance.id}.header.md`), 'utf8')).toContain(file)
  })

  test('no task: it starts, and its first prompt says to pick up the conversation', async () => {
    const f = await fixture()
    await f.putThread('main', [line(5, 'Alex: where were we', 'in')])
    const r = await f.svc.start({ agent: 'helperbot', task: '', context: { from: 'web:main', messages: 5 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.instance.task).toBe('')
    const header = await readFile(join(f.home, 'instances', `${r.instance.id}.header.md`), 'utf8')
    expect(header).toContain('pick up a conversation')
    expect(header).toContain('wait for the person\'s next message in your own thread')
    expect(header).not.toContain('Your task:')
  })

  test('no task and nothing recent, or no such thread, or no context at all: refused with what to do', async () => {
    const f = await fixture()
    await f.putThread('main', [line(300, 'long ago')])
    const stale = await f.svc.start({ agent: 'helperbot', task: '', context: { from: 'web:main' } })
    expect(!stale.ok && stale.error).toContain('widen --context-minutes')
    const wide = await f.svc.start({ agent: 'helperbot', task: '', context: { from: 'web:main', minutes: 600 } })
    expect(wide.ok).toBe(true)
    const none = await f.svc.start({ agent: 'helperbot', task: '', context: { from: 'web:nope' } })
    expect(!none.ok && none.error).toContain("no chat thread 'nope'")
    const bare = await f.svc.start({ agent: 'helperbot', task: '' })
    expect(!bare.ok && bare.error).toContain('--context-from')
  })

  test('a secret in the recent chat stops the start, without showing it', async () => {
    const f = await fixture()
    const secret = `sk-ant-${'a1B2c3D4e5'.repeat(6)}`
    await f.putThread('main', [line(2, `my key is ${secret}`)])
    const r = await f.svc.start({ agent: 'helperbot', task: 'go on', context: { from: 'web:main' } })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('looks like a secret')
    expect(r.error).not.toContain(secret)
  })

  test('the task may be 8000 characters, not more', async () => {
    const f = await fixture()
    expect(TASK_MAX).toBe(8000)
    expect((await f.svc.start({ agent: 'helperbot', task: 'a'.repeat(8000) })).ok).toBe(true)
    const over = await f.svc.start({ agent: 'helperbot', task: 'a'.repeat(8001) })
    expect(!over.ok && over.error).toContain('over 8000 characters')
  })
})

describe('a package carries the chat', () => {
  test('context/recent-chat.md is in the package, in the context part', async () => {
    const f = await fixture()
    const text = recentChatText([line(3, 'Alex: hello')], { thread: 'main' })!.text
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir: f.agentDir }, undefined, [], { jobId: 'j-abcdef1', now: NOW, worker: 'demo-linux', tools: JOB_TOOL_NAMES, context: text })
    const files = readTarGz(b.gz, { maxCompressed: 1 << 22, maxBytes: 1 << 22, maxFiles: 400 })
    expect(files.find(x => x.path === RECENT_CHAT_PATH)?.data.toString()).toContain('Alex: hello')
    expect(b.parts.find(p => p.path === RECENT_CHAT_PATH)?.part).toBe('context')
  })
  test('a secret in it stops the package like any other file', async () => {
    const f = await fixture()
    const secret = `sk-ant-${'a1B2c3D4e5'.repeat(6)}`
    await expect(buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir: f.agentDir }, undefined, [], { jobId: 'j-abcdef1', now: NOW, context: `- you: ${secret}` })).rejects.toThrow(/looks like a secret/)
  })
})

describe('placement: a file only this computer has keeps the clone here', () => {
  test('absolute paths under the home folder that exist', () => {
    const exists = (p: string) => p === '/home/demo/notes/plan.md'
    expect(localOnlyPaths('read /home/demo/notes/plan.md, then /home/demo/missing.txt and /etc/hosts', '/home/demo', exists)).toEqual(['/home/demo/notes/plan.md'])
    expect(localOnlyPaths('nothing here', '/home/demo', () => true)).toEqual([])
  })

  async function cli(args: string[], o: { exists?: (p: string) => boolean; cwd?: string } = {}) {
    const f = await fixture()
    await f.putThread('main', [line(2, 'see /home/demo/garden/seeds.csv please')])
    const out: string[] = []
    let placed = 0
    const remote: object[] = []
    const code = await runInstanceCli(['start', 'helperbot', ...args], {
      home: f.home, env: {}, cwd: o.cwd ?? f.home, write: s => out.push(s), service: f.svc, now: () => NOW,
      homeDir: '/home/demo', exists: o.exists ?? (() => false),
      instanceCaller: { list: async () => [], has: async () => false } as never,
      place: async () => { placed++; return { computer: 'demo-linux', local: false, line: 'sent to demo-linux' } },
      startRemoteAsOwner: async b => { remote.push(b); return { ok: true, instance: { id: 'i-0000000a', agent: 'helperbot', task: b.task, address: 'x', thread: 'i-0000000a' } as never } },
    })
    return { code, out: out.join(''), placed, remote, f }
  }

  test('the task names a local file: it stays here and says why; the router is not asked', async () => {
    const r = await cli(['--task', 'summarise /home/demo/notes/plan.md'], { exists: p => p.endsWith('plan.md') })
    expect(r.code).toBe(0)
    expect(r.placed).toBe(0)
    expect(r.remote).toEqual([])
    expect(r.out).toContain('stays on this computer')
    expect(r.out).toContain('plan.md')
    expect(r.out.split('\n')[0]).not.toContain('/home/demo')
  })
  test('the recent chat names a local file: the same', async () => {
    const r = await cli(['--context-from', 'web:main'], { exists: p => p.endsWith('seeds.csv') })
    expect(r.code).toBe(0)
    expect(r.placed).toBe(0)
    expect(r.out).toContain('stays on this computer')
    expect(r.out).toContain('context: the last 1 message of web:main')
  })
  test('no local path: today\'s routing', async () => {
    const r = await cli(['--task', 'summarise /home/demo/notes/plan.md'])
    expect(r.placed).toBe(1)
    expect(r.remote.length).toBe(1)
    expect(r.out).toContain('sent to demo-linux')
  })
  test('--on is always obeyed', async () => {
    const r = await cli(['--task', 'summarise /home/demo/notes/plan.md', '--on', 'demo-linux'], { exists: () => true })
    expect(r.remote.length).toBe(1)
    expect(r.out).not.toContain('stays on this computer')
  })

  test('--task-file, and the flag mistakes', async () => {
    const dir = await temp()
    await writeFile(join(dir, 'brief.md'), `${'long brief. '.repeat(300)}\n`)
    const ok = await cli(['--task-file', 'brief.md'], { cwd: dir })
    expect(ok.code).toBe(0)
    const both = await cli(['--task', 'x', '--task-file', 'brief.md'], { cwd: dir })
    expect(both.code).toBe(2)
    expect(both.out).toContain('not both')
    const missing = await cli(['--task-file', 'nope.md'], { cwd: dir })
    expect(missing.out).toContain('cannot read --task-file')
    const lonely = await cli(['--task', 'x', '--context-minutes', '10'])
    expect(lonely.out).toContain('go with --context-from')
    const bad = await cli(['--context-from', 'web:main', '--context-messages', '0'])
    expect(bad.out).toContain('whole number')
    const nothing = await cli([])
    expect(nothing.code).toBe(2)
    expect(nothing.out).toContain('--context-from')
  })
})
