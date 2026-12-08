// The memory budget: a dashboard process stays under 0.5 GB, so reading a transcript must cost
// about one chunk plus one line, however big the file. This writes a big synthetic transcript
// (streamed to disk, never held whole), runs each gather in a fresh child process, and asserts
// the child's peak RSS grew far less than the file. Reading the file whole (the old way) grows
// it by several times the file size.
//
// TRANSCRIPT_BUDGET_MB sets the file size (default 200). TRANSCRIPT_BUDGET_ROOT runs the gathers
// from another checkout, to see this fail on code that reads whole files.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeProjectDir } from '../src/commands/usage.ts'
import { mkdtemp } from './tmp'

const SIZE_MB = Number(process.env.TRANSCRIPT_BUDGET_MB) || 200
const GROWTH_LIMIT_MB = 150
const NOW = new Date('2026-01-22T12:00:00Z')
const BOT_DIR = '/tmp/bots/bigbot'
const CHILD = join(import.meta.dir, 'fixtures', 'transcript-budget-child.ts')

let base: string
let pairs = 0

// One tool call and its result: a small assistant line and a ~20 KB tool_result, the shape that
// makes real transcripts big.
const filler = 'lorem ipsum dolor sit amet '.repeat(760)
function pair(i: number): string {
  const ts = new Date(NOW.getTime() - 3600_000 + (i % 3_000_000)).toISOString()
  const a = JSON.stringify({
    type: 'assistant', timestamp: ts, sessionId: 'bigsession', requestId: `req-${i}`,
    message: { id: `m${i}`, model: 'claude-opus-4-8', usage: { input_tokens: 10, output_tokens: 5 },
      content: [{ type: 'tool_use', id: `tu${i}`, name: 'Read', input: { file_path: `/f/${i}` } }] },
  })
  const u = JSON.stringify({
    type: 'user', timestamp: ts,
    message: { content: [{ type: 'tool_result', tool_use_id: `tu${i}`, is_error: false, content: filler }] },
  })
  return `${a}\n${u}\n`
}

// Every RUN_EVERY pairs, a scheduled run and its answer: no usage and no tool call, so the
// telemetry and usage counts are the pairs alone.
const RUN_EVERY = 1000
let runs = 0
function scheduledRun(i: number): string {
  const ts = new Date(NOW.getTime() - 3600_000 + (i % 3_000_000)).toISOString()
  runs++
  return `${JSON.stringify({ type: 'user', origin: { kind: 'human' }, timestamp: ts, message: { role: 'user', content: `[scheduled-tick 2026-01-22 11:00] Time to run the "brief" schedule — do it ${i}` } })}\n` +
    `${JSON.stringify({ type: 'assistant', timestamp: ts, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] } })}\n`
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-budget-'))
  const dir = join(base, encodeProjectDir(BOT_DIR))
  await mkdir(dir, { recursive: true })
  const fh = await open(join(dir, 'big.jsonl'), 'w')
  try {
    let written = 0
    while (written < SIZE_MB * 1024 * 1024) {
      let batch = ''
      for (let k = 0; k < 200; k++) {
        if (pairs % RUN_EVERY === 0) batch += scheduledRun(pairs)
        batch += pair(pairs++)
      }
      await fh.write(batch)
      written += Buffer.byteLength(batch)
    }
  } finally {
    await fh.close()
  }
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

async function gatherInChild(what: 'telemetry' | 'usage' | 'schedules'): Promise<{ growthMb: number; count: number }> {
  const args = [process.execPath, CHILD, what, base, BOT_DIR, NOW.toISOString()]
  if (process.env.TRANSCRIPT_BUDGET_ROOT) args.push(process.env.TRANSCRIPT_BUDGET_ROOT)
  const proc = Bun.spawn(args, { stdout: 'pipe', stderr: 'inherit' })
  const out = await new Response(proc.stdout).text()
  expect(await proc.exited).toBe(0)
  if (process.env.TRANSCRIPT_BUDGET_DEBUG) console.log(what, out.trim())
  const r = JSON.parse(out.trim().split('\n').pop()!) as { beforeKb: number; afterKb: number; count: number }
  return { growthMb: (r.afterKb - r.beforeKb) / 1024, count: r.count }
}

describe(`reading a ${SIZE_MB} MB transcript stays within the memory budget`, () => {
  test('telemetry', async () => {
    const { growthMb, count } = await gatherInChild('telemetry')
    expect(count).toBe(pairs)
    expect(growthMb).toBeLessThan(GROWTH_LIMIT_MB)
  }, 30_000)

  test('usage', async () => {
    const { growthMb, count } = await gatherInChild('usage')
    expect(count).toBe(pairs)
    expect(growthMb).toBeLessThan(GROWTH_LIMIT_MB)
  }, 30_000)

  // The first read parses the file; the polls after it find it unchanged.
  test('schedule runs, read and polled', async () => {
    const { growthMb, count } = await gatherInChild('schedules')
    expect(count).toBe(runs)
    expect(growthMb).toBeLessThan(GROWTH_LIMIT_MB)
  }, 30_000)
})
