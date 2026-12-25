// What a usage report reads of the job records (board/usage-report.ts, workers/clone-jobs.ts jobNumbers): with thousands kept
// and a dozen agents, reading them all again for each agent was gigabytes for one page. A record is read again only when it
// changed, and everything a report says is as if it had been. Invented data only. tools/perf/daemon-busy.ts measures it.
import { describe, expect, test } from 'bun:test'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runUsage } from '../src/board/usage-run.ts'
import { newTaskFile } from '../src/board/store.ts'
import type { UsageReport } from '../src/board/usage-report.ts'
import { createScanCache } from '../src/plan/agent-scan.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { jobsAt } from '../src/workers/index.ts'
import { mkdtemp } from './tmp.ts'

const NOW = Date.UTC(2026, 11, 10, 12, 0)
const AGENTS = ['helperbot', 'notesbot']
const SESSION = '00000001-1111-4222-8333-444455556666'

async function home() {
  const h = await mkdtemp(join(tmpdir(), 'syai-usage-read-'))
  await mkdir(join(h, 'jobs'), { recursive: true })
  await mkdir(join(h, 'bots'), { recursive: true })
  for (const a of AGENTS) {
    const dir = join(h, 'agents', a)
    await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
    await mkdir(join(dir, '.watchdog'), { recursive: true })
    await writeFile(join(h, 'bots', `${a}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    await writeFile(join(dir, 'backlog', 'config.yml'), 'task_prefix: "EXA"\nstatuses: ["To Do", "In Progress", "Done"]\n')
    await writeFile(join(dir, 'backlog', 'tasks', 'exa-1 - Example.md'), newTaskFile({ id: 'EXA-1', title: 'Example', status: 'To Do', assignee: [], labels: [], ordinal: 1000, description: 'Invented.' }, new Date(NOW)))
    await writeFile(join(dir, '.watchdog', 'board-feed.jsonl'), `${JSON.stringify({ ts: new Date(NOW - 3 * 86_400_000).toISOString(), bot: a, id: 'EXA-1', title: 'Example', kind: 'note', by: 'bot' })}\n`)
  }
  return h
}
const put = async (h: string, id: string, o: Record<string, unknown>) => {
  const file = join(h, 'jobs', `${id}.json`)
  await writeFile(`${file}.tmp`, JSON.stringify({ id, worker: 'demo-host', prompt: 'words', status: 'done', createdAt: NOW - 3_600_000, endedAt: NOW - 60_000, agent: 'helperbot', result: 'more words', doneCall: { summary: 'said', at: 1 }, package: { sha256: 'x', files: 1, bytes: 1 }, ...o }))
  await rename(`${file}.tmp`, file)
}
const clone = (id: string, sessionId?: string) => ({ id, task: 't', session: 's', address: 'a', thread: 't', questions: [], ...(sessionId ? { sessionId } : {}) })

describe('the job records behind a usage report', () => {
  test('a second report reads no record again; one that changed is read, and the report says so', async () => {
    const h = await home()
    await put(h, 'j-aaaaaa', { clone: clone('i-0000000a'), costUsd: 2 })
    const ask = async () => ((await runUsage({ home: h, now: new Date(NOW), by: 'session', turns: { cache: createScanCache(), root: join(h, 'projects') } })) as UsageReport).sessions.map(s => [s.id, s.costUsd])
    expect(await ask()).toEqual([['i-0000000a', 2]])
    const [before] = await jobsAt(h).numbers()
    expect(await ask()).toEqual([['i-0000000a', 2]])
    // The very same object: the record was not parsed again.
    expect((await jobsAt(h).numbers())[0]).toBe(before!)
    // Written again (a late end), and a new one.
    await put(h, 'j-aaaaaa', { clone: clone('i-0000000a'), costUsd: 4.5 })
    await put(h, 'j-bbbbbb', { clone: clone('i-0000000b'), costUsd: 1, agent: 'notesbot' })
    expect(await ask()).toEqual([['i-0000000a', 4.5], ['i-0000000b', 1]])
    await rm(join(h, 'jobs', 'j-aaaaaa.json'))
    expect(await ask()).toEqual([['i-0000000b', 1]])
  })

  test("a clone's own session is told apart from its agent's, for each agent", async () => {
    const h = await home()
    for (const a of AGENTS) {
      const dir = join(h, 'projects', escapeCwd(join(h, 'agents', a)))
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, `${SESSION}.jsonl`), `${JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - 1_800_000).toISOString(), message: { id: `m-${a}`, model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })}\n`)
    }
    await put(h, 'j-aaaaaa', { worker: 'this-computer', clone: clone('i-0000000a', SESSION) })
    const r = (await runUsage({ home: h, now: new Date(NOW), by: 'session', turns: { cache: createScanCache(), root: join(h, 'projects') } })) as UsageReport
    expect(r.sessions.map(s => [s.agent, s.id]).sort()).toEqual([['helperbot', 'i-0000000a'], ['notesbot', SESSION]])
  })

  test('the numbers leave the long parts out, come in the order of the folder, and are the same for reports asked for at once', async () => {
    const h = await home()
    for (const id of ['j-cccccc', 'j-aaaaaa', 'j-bbbbbb']) await put(h, id, {})
    await writeFile(join(h, 'jobs', 'j-dddddd.json'), '{"id": "j-dd')
    const [a, b] = await Promise.all([jobsAt(h).numbers(), jobsAt(h).numbers()])
    expect(a).toEqual(b)
    expect(a.map(j => j.id)).toEqual((await jobsAt(h).reader()()).map(j => j.id))
    for (const j of a) expect([j.prompt, j.result, j.doneCall, j.package]).toEqual(['', undefined, undefined, undefined])
    // The same objects: nothing was read twice.
    expect(a.every((j, i) => j === b[i])).toBe(true)
  })
})
