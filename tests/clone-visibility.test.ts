// A PARENT AGENT SEES ITS CLONES: it reads each clone's thread with the owner (`instance show`, `list --last`), and the
// notice that a job a clone started has ended reaches that clone, with a marked copy to the agent. Invented data, temp homes.

import type { InstanceService } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneLastLine, cloneLog, cloneLogLine } from '../src/instances/clone-log.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { appendMessage, appendSide } from '../src/chat/store.ts'
import { jobNotifier } from '../src/workers/job-notice-send.ts'
import type { Job } from '../src/workers/job-store.ts'
import type { Instance } from '../src/workers/instance.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'clone-vis-')); dirs.push(d); return d }

const inst = (o: Partial<Instance> = {}): Instance => ({
  id: 'i-00000001', agent: 'helperbot', task: 'sort the tomato notes', state: 'running', address: 'helperbot+i-00000001', thread: 'i-00000001',
  created: Date.parse('2026-12-14T09:00:00Z'), ...o,
}) as Instance
const service = (list: Instance[]): InstanceService => ({
  list: async () => list, get: async (id: string) => list.find(i => i.id === id) ?? null, activity: async () => ({}),
}) as unknown as InstanceService

describe('clone-log formatting', () => {
  const NY = 'America/New_York' // the same local-time formatter `job status` uses
  const msgs = [
    { direction: 'in' as const, text: 'please sort\nthe notes', ts: '2026-12-14T09:05:00Z' },
    { direction: 'out' as const, text: 'On it. I will have it by noon.', ts: '2026-12-14T09:06:00Z' },
    { direction: 'out' as const, text: 'Which folder?', ts: '2026-12-14T09:07:00Z', side: 'to-original' as const, ask: true as const },
    { direction: 'out' as const, text: '   ', ts: '2026-12-14T09:08:00Z' },
  ]
  test('who, time and one plain line each', () => {
    expect(cloneLogLine(msgs[0]!, 'i-1', 'helperbot', undefined, NY)).toBe('2026-12-14 04:05 EST  owner: please sort the notes')
    expect(cloneLog(msgs, 'i-1', 'helperbot', 10, NY)).toEqual([
      '2026-12-14 04:05 EST  owner: please sort the notes',
      '2026-12-14 04:06 EST  i-1: On it. I will have it by noon.',
      '2026-12-14 04:07 EST  i-1 to helperbot (question): Which folder?',
    ])
    expect(cloneLog(msgs, 'i-1', 'helperbot', 1)).toHaveLength(1)
  })
  test('the last line is cut short, and empty is empty', () => {
    expect(cloneLastLine(msgs, 'i-1', 'helperbot')).toContain('Which folder?')
    expect(cloneLastLine([{ direction: 'out', text: 'x'.repeat(500), ts: '2026-12-14T09:05:00Z' }], 'i-1', 'helperbot').length).toBeLessThan(140)
    expect(cloneLastLine([], 'i-1', 'helperbot')).toBe('')
  })
})

describe('instance show and list --last', () => {
  async function setup() {
    const home = await temp()
    await appendMessage(home, 'helperbot', 'i-00000001', 'in', 'please sort the notes')
    await appendMessage(home, 'helperbot', 'i-00000001', 'out', 'Promise: done by noon.')
    await appendSide(home, 'helperbot', 'i-00000001', 'to-original', 'Which folder?', true)
    const lines: string[] = []
    const run = (args: string[], env: Record<string, string> = {}, list = [inst(), inst({ id: 'i-00000002', agent: 'otherbot', thread: 'i-00000002' })]) =>
      runInstanceCli(args, { home, env, cwd: home, write: s => lines.push(s), service: service(list) }).then(code => ({ code, text: lines.splice(0).join('') }))
    return { run }
  }
  test('the owner and the parent agent read the thread', async () => {
    const { run } = await setup()
    for (const env of [{} as Record<string, string>, { BOT_NAME: 'helperbot' }]) {
      const r = await run(['show', 'i-00000001', '--messages', '2'], env)
      expect(r.code).toBe(0)
      expect(r.text).toContain('Instance i-00000001 of helperbot')
      expect(r.text).toContain('i-00000001: Promise: done by noon.')
      expect(r.text).toContain('i-00000001 to helperbot (question): Which folder?')
      expect(r.text).not.toContain('please sort')
    }
  })
  test('another agent, and a clone, are refused', async () => {
    const { run } = await setup()
    const other = await run(['show', 'i-00000001'], { BOT_NAME: 'otherbot' })
    expect(other.code).toBe(1)
    expect(other.text).toContain('refused')
    expect(other.text).not.toContain('Promise')
    const clone = await run(['show', 'i-00000001'], { BOT_NAME: 'helperbot', SEEYOURAI_INSTANCE: 'i-00000002' })
    expect(clone.code).toBe(1)
    expect((await run(['show', 'i-ffffffff'])).code).toBe(1)
    expect((await run(['show'])).code).toBe(2)
    expect((await run(['show', 'i-00000001', '--messages', '0'])).code).toBe(2)
  })
  test('list --last adds the latest line, only for clones the caller may read', async () => {
    const { run } = await setup()
    const owner = await run(['list', '--last'])
    expect(owner.text).toContain('    last: ')
    expect(owner.text).toContain('Which folder?')
    expect(owner.text).toContain('(no messages yet)') // otherbot's clone has no thread
    const bot = await run(['list', '--last'], { BOT_NAME: 'helperbot' })
    expect(bot.text).toContain('Which folder?')
    expect(bot.text.match(/last:/g)).toHaveLength(1)
    expect((await run(['list'])).text).not.toContain('last:')
  })
})

describe('a job a clone started: the notice goes to the clone, a marked copy to the agent', () => {
  const job = (o: Partial<Job> = {}) => ({ id: 'j-abc123', status: 'succeeded', ...o }) as Job
  async function home() {
    const h = await temp()
    await mkdir(join(h, 'bots'), { recursive: true })
    await writeFile(join(h, 'bots', 'helperbot.env'), 'BOT_CMD=true\n')
    return h
  }
  const read = async (h: string, box: string) => {
    const dir = join(h, 'mail', box, 'inbox')
    return Promise.all((await readdir(dir).catch(() => [])).map(async f => JSON.parse(await readFile(join(dir, f), 'utf8')) as { from: string; subject: string; text: string }))
  }
  test('both get it, the agent\'s copy says which clone', async () => {
    const h = await home()
    await jobNotifier({ seeyouraiHome: h }).mail!('helperbot', job({ startedByClone: 'i-00000001' }), 'job j-abc123: done')
    const [toClone] = await read(h, 'helperbot+i-00000001')
    expect(toClone).toMatchObject({ from: 'helperbot+j-abc123', subject: 'job j-abc123 ended' })
    expect(toClone!.text).toContain('job j-abc123: done')
    const [toAgent] = await read(h, 'helperbot')
    expect(toAgent!.subject).toBe('job j-abc123 ended (started by clone i-00000001)')
    expect(toAgent!.text.startsWith('Started by clone i-00000001.')).toBe(true)
  })
  test('a job nobody cloned goes to the agent only, as before', async () => {
    const h = await home()
    await jobNotifier({ seeyouraiHome: h }).mail!('helperbot', job(), 'job j-abc123: done')
    expect(await read(h, 'helperbot+i-00000001')).toEqual([])
    const [toAgent] = await read(h, 'helperbot')
    expect(toAgent!.subject).toBe('job j-abc123 ended')
    expect(toAgent!.text).not.toContain('Started by clone')
  })
})
