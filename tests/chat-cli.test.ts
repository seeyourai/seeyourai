import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendMessage, readThread } from '../src/commands/chat.ts'
import { chatSend, chatShow, chatThreads } from '../src/cli/chat-cli.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtemp } from './tmp'

let home: string
let sock: string
let out: string[]
const d = () => ({ seeyouraiHome: home, say: (l: string) => { out.push(l) }, pollMs: 50 })
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-chatcli-'))
  sock = await mkdtemp('/tmp/bhc-')
  out = []
})
afterEach(async () => {
  await killTestServer(sock)
  await rm(home, { recursive: true, force: true })
  await rm(sock, { recursive: true, force: true })
})

test('sends, waits, prints the answer to this message only', async () => {
  await appendMessage(home, 'scout', 'voice', 'out', 'an older line')
  let looked!: () => void
  const waiting = new Promise<void>(r => { looked = r })
  // Its first wait between looks: it has sent, looked, and found no answer to this message.
  const going = chatSend({ ...d(), sleep: ms => { looked(); return Bun.sleep(ms) } }, 'scout', 'voice', 'hello', 5000)
  await waiting
  expect(out).toEqual([])
  await appendMessage(home, 'scout', 'voice', 'out', 'hi\x1b]0;title\x07 there\x9b2J\nsecond line')
  expect(await going).toBe(true)
  expect(out).toEqual(['hi]0;title there2J\nsecond line'])
  expect((await readThread(home, 'scout', 'voice')).map(m => [m.direction, m.text])[1]).toEqual(['in', 'hello'])
})

test('no answer: says so, and the message stays sent', async () => {
  const t = Date.now()
  expect(await chatSend(d(), 'scout', 'voice', 'hello', 300)).toBe(false)
  expect(Date.now() - t).toBeLessThan(3000)
  expect((await readThread(home, 'scout', 'voice')).length).toBe(1)
})

test('a file goes with it, as from the Talk tab', async () => {
  const file = join(home, 'cat.png')
  await writeFile(file, 'x')
  expect(await chatSend(d(), 'scout', 'voice', 'look', 100, file)).toBe(false)
  const [m] = await readThread(home, 'scout', 'voice')
  expect(m!.text).toMatch(/^look\n\[attached image: .*\/web\/attachments\/voice-[0-9a-f]{8}\.png \| cat\.png \| 1 bytes\]$/)
  await expect(chatSend(d(), 'scout', 'voice', '', 100, home)).rejects.toThrow('no such file')
  expect((await readThread(home, 'scout', 'voice')).length).toBe(1)
})

test('shows the last messages and the conversations', async () => {
  for (let i = 0; i < 5; i++) await appendMessage(home, 'scout', 'voice', i % 2 ? 'out' : 'in', `m${i}`)
  await chatShow(d(), 'scout', 'voice', 2)
  expect(out.map(l => l.replace(/^\[.*?\] /, ''))).toEqual(['scout: m3', 'you: m4'])
  out = []
  await chatThreads(d(), 'scout')
  expect(out).toHaveLength(1)
  expect(out[0]).toContain('5 messages')
})

test('the command refuses what nobody would read', async () => {
  const cli = async (...args: string[]) => {
    const p = Bun.spawn(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'chat', ...args], { env: { ...process.env, SEEYOURAI_HOME: home, TMUX_TMPDIR: sock }, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
    return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited }
  }
  expect((await cli('nobody', 'hi')).err).toContain('no such agent here')
  const dir = join(home, 'brain')
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(dir)
  await writeFile(join(home, 'bots', 'scout.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\n`)
  expect((await cli('scout', 'hi')).err).toContain('no web chat channel')
  await writeFile(join(dir, '.mcp.json'), '{"mcpServers":{"web":{"command":"x"}}}')
  expect((await cli('scout', 'hi')).err).toContain('is not running')
  expect((await cli('scout', '--wait', 'x', 'hi')).err).toContain('--wait takes')
  expect(await readThread(home, 'scout', 'voice')).toEqual([])
  const read = await cli('scout')
  expect(read.code).toBe(0)
  expect(read.out).toContain('nothing said')
})

const fakeClones = (state: 'running' | 'ended', alive = true) => {
  const said: [string, string, string][] = []
  return { said, instances: { get: async (id: string) => (id === 'i-0a1b2c3d' ? ({ id, agent: 'scout', state } as never) : null), say: async (id: string, from: string, text: string) => { said.push([id, from, text]); return alive } } }
}

test('a clone thread: the message is typed to the clone and shown as from the CLI', async () => {
  const c = fakeClones('running')
  expect(await chatSend({ ...d(), instances: c.instances }, 'scout', 'i-0a1b2c3d', 'hello clone', 100)).toBe(false)
  expect(c.said.length).toBe(1)
  expect(c.said[0]![0]).toBe('i-0a1b2c3d')
  expect(c.said[0]![2]).toBe('hello clone')
  const [m] = await readThread(home, 'scout', 'i-0a1b2c3d')
  expect([m!.direction, m!.text, m!.device]).toEqual(['in', 'hello clone', c.said[0]![1]])
})

test('a clone that has ended, is not running, or is not this agent’s is refused', async () => {
  const ended = fakeClones('ended')
  await expect(chatSend({ ...d(), instances: ended.instances }, 'scout', 'i-0a1b2c3d', 'hi', 100)).rejects.toThrow(/ended/)
  expect(ended.said).toEqual([])
  expect(await readThread(home, 'scout', 'i-0a1b2c3d')).toEqual([])
  await expect(chatSend({ ...d(), instances: fakeClones('running', false).instances }, 'scout', 'i-0a1b2c3d', 'hi', 100)).rejects.toThrow(/could not be reached/)
  await expect(chatSend({ ...d(), instances: fakeClones('running').instances }, 'other', 'i-0a1b2c3d', 'hi', 100)).rejects.toThrow(/no such clone/)
  await expect(chatSend(d(), 'scout', 'i-0a1b2c3d', 'hi', 100)).rejects.toThrow(/cannot be reached/)
})
