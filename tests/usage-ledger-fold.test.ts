// the usage ledger is folded by byte offset; a write's dedupe check is a set lookup and
// appends cost only the new bytes. Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendUsage, appendUsageBatch, boardUsage, cardUsage, readUsageLines, readUsageParts, setUsageLedgerFs, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { rebuildTurnUsage } from '../src/lib/bot/board-usage-turns.ts'
import { boardDir } from '../src/lib/bot/board-spaces.ts'
import { boardLockPath } from '../src/lib/bot/board-lock.ts'
import { tryMachineLock } from '../src/lib/system/machine-lock.ts'
import { nodeTranscriptFs, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { mkdtemp } from './tmp'

const line = (i: number): UsageLine => ({
  key: `job:j-${i}`, card: `TASK-${i % 7}`, agent: 'helperbot', kind: 'job', at: '2026-12-01T00:00:00.000Z', model: 'm',
  tokens: { input: i, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: i / 100,
})

function countingFs() {
  const stats = { bytes: 0 }
  const fs: TranscriptFs = {
    stat: nodeTranscriptFs.stat,
    open: async p => {
      const h = await nodeTranscriptFs.open(p)
      return { read: async (b, at) => { const n = await h.read(b, at); stats.bytes += n; return n }, close: () => h.close() }
    },
  }
  return { fs, stats }
}

async function withDir(fn: (botDir: string) => Promise<void>) {
  const botDir = await mkdtemp(join(tmpdir(), 'syai-ledger-fold-'))
  await mkdir(boardDir(botDir), { recursive: true })
  try { await fn(botDir) } finally { setUsageLedgerFs() }
}

describe('usage ledger fold', () => {
  test('a write reads only the new bytes, and a repeated key adds nothing', async () => {
    await withDir(async botDir => {
      const { fs, stats } = countingFs()
      setUsageLedgerFs(fs)
      expect(await appendUsageBatch(botDir, Array.from({ length: 3000 }, (_, i) => line(i)))).toBe(3000)
      expect((await readUsageLines(botDir)).length).toBe(3000)
      const full = stats.bytes
      expect(full).toBeGreaterThan(100_000)
      stats.bytes = 0
      expect(await appendUsage(botDir, line(3000))).toBe(true)
      expect(await appendUsage(botDir, line(3000))).toBe(false)
      expect(await appendUsage(botDir, line(5))).toBe(false)
      expect(stats.bytes).toBeLessThan(2000) // one new line plus the signature, not the ledger
      const lines = await readUsageLines(botDir)
      expect(lines.length).toBe(3001)
      expect(lines[3000]!.key).toBe('job:j-3000')
    })
  })

  test('results match a plain parse: junk and torn lines are skipped, and a rewritten ledger is re-read', async () => {
    await withDir(async botDir => {
      const file = join(boardDir(botDir), 'usage.jsonl')
      await writeFile(file, `${JSON.stringify(line(1))}\nnot json\n${JSON.stringify({ key: 'x' })}\n${JSON.stringify(line(2))}\n{"key":"job:torn"`)
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-1', 'job:j-2'])
      await writeFile(`${file}.tmp`, `${JSON.stringify(line(9))}\n`)
      await rename(`${file}.tmp`, file)
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-9'])
      expect(await appendUsage(botDir, line(9))).toBe(false)
      expect(await readUsageLines(join(botDir, 'nowhere'))).toEqual([])
    })
  })
describe('usage ledger with archives (usage.archive/)', () => {
  test('archives then the live file read as one ledger; a key in an archive is not written again; each archive is read once', async () => {
    await withDir(async botDir => {
      const { fs, stats } = countingFs()
      setUsageLedgerFs(fs)
      const dir = boardDir(botDir)
      await mkdir(join(dir, 'usage.archive'), { recursive: true })
      const text = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => JSON.stringify(line(from + i)) + '\n').join('')
      await writeFile(join(dir, 'usage.archive', '2026-10.jsonl'), text(0, 100))
      await writeFile(join(dir, 'usage.archive', '2026-11.jsonl'), text(100, 200))
      await writeFile(join(dir, 'usage.jsonl'), text(200, 210))
      const together = await mkdtemp(join(tmpdir(), 'syai-ledger-one-'))
      await mkdir(boardDir(together), { recursive: true })
      await writeFile(join(boardDir(together), 'usage.jsonl'), text(0, 210))
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual((await readUsageLines(together)).map(l => l.key))
      expect(await appendUsage(botDir, line(5))).toBe(false) // in the oldest archive
      expect(await appendUsage(botDir, line(150))).toBe(false)
      expect(await appendUsage(botDir, line(205))).toBe(false)
      expect(await appendUsage(botDir, line(300))).toBe(true)
      expect(await appendUsageBatch(botDir, [line(7), line(301), line(301)])).toBe(1)
      expect((await readUsageLines(botDir)).length).toBe(212)
      // The archives are folded once: more reads and a write cost only the new bytes.
      stats.bytes = 0
      expect(await appendUsage(botDir, line(302))).toBe(true)
      expect(stats.bytes).toBeLessThan(2000)
    })
  })

  test('with no archive folder the ledger reads as before; the rebuild rewrites only the live file', async () => {
    await withDir(async botDir => {
      const dir = boardDir(botDir)
      await writeFile(join(dir, 'usage.jsonl'), `${JSON.stringify(line(1))}\n`)
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-1'])
      await mkdir(join(dir, 'usage.archive'), { recursive: true })
      const turn = (key: string): UsageLine => ({ ...line(2), key, kind: 'turns', agent: 'helperbot' })
      await writeFile(join(dir, 'usage.archive', '2026-11.jsonl'), `${JSON.stringify(turn('turns:old:1'))}\n`)
      await writeFile(join(dir, 'usage.jsonl'), `${JSON.stringify(line(1))}\n${JSON.stringify(turn('turns:live:2'))}\n`)
      const r = await rebuildTurnUsage(botDir, 'helperbot', { events: [] })
      expect([r.removed, r.written]).toEqual([1, 1]) // the live turn line, written back; the archived one is not touched
      expect((await readUsageParts(botDir)).live.map(l => l.key)).toEqual(['job:j-1', 'turns:live:2'])
      expect((await readUsageParts(botDir)).archived.map(l => l.key)).toEqual(['turns:old:1'])
      expect(r.before.topCards.length).toBeGreaterThan(0)
    })
  })
})
})

describe('a usage line counts once', () => {
  const rowsOf = async (botDir: string) => (await readFile(join(boardDir(botDir), 'usage.jsonl'), 'utf8')).split('\n').filter(Boolean)

  test('a ledger that already holds the same lines several times is read as one of each, the archives included', async () => {
    await withDir(async botDir => {
      const dir = boardDir(botDir)
      const text = [1, 2, 3].map(i => `${JSON.stringify(line(i))}\n`).join('')
      await writeFile(join(dir, 'usage.jsonl'), text.repeat(8))
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-1', 'job:j-2', 'job:j-3'])
      expect(await cardUsage(botDir, 'TASK-2')).toMatchObject({ slices: 1, costUsd: 0.02 })
      expect((await boardUsage(botDir)).get('task-3')).toMatchObject({ slices: 1, costUsd: 0.03 })
      await mkdir(join(dir, 'usage.archive'), { recursive: true })
      await writeFile(join(dir, 'usage.archive', '2026-11.jsonl'), text)
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-1', 'job:j-2', 'job:j-3'])
    })
  })

  test('the same batch written many times at once in one process lands once', async () => {
    await withDir(async botDir => {
      const batch = Array.from({ length: 20 }, (_, i) => line(i))
      const wrote = await Promise.all(Array.from({ length: 8 }, () => appendUsageBatch(botDir, batch)))
      expect(wrote.reduce((a, b) => a + b, 0)).toBe(20)
      expect(await rowsOf(botDir)).toHaveLength(20)
    })
  })

  test('the same batch written by several processes at once lands once', async () => {
    await withDir(async botDir => {
      const script = join(botDir, 'child.ts')
      await writeFile(script, `
import { appendUsageBatch } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'lib', 'bot', 'board-usage.ts'))}
const [dir, at, batch] = process.argv.slice(2)
await new Promise(r => setTimeout(r, Number(at) - Date.now()))
process.stdout.write(String(await appendUsageBatch(dir!, JSON.parse(batch!))))
`)
      const batch = JSON.stringify(Array.from({ length: 20 }, (_, i) => line(i)))
      const at = String(Date.now() + 1500)
      const wrote = await Promise.all(Array.from({ length: 6 }, async () => {
        const p = Bun.spawn([process.execPath, script, botDir, at, batch], { stdout: 'pipe', stderr: 'inherit' })
        const out = await new Response(p.stdout).text()
        expect(await p.exited).toBe(0)
        return Number(out)
      }))
      expect(wrote.reduce((a, b) => a + b, 0)).toBe(20)
      expect(await rowsOf(botDir)).toHaveLength(20)
    })
  })

  test('a lock that never comes free does not lose the line', async () => {
    await withDir(async botDir => {
      const release = tryMachineLock(boardLockPath(boardDir(botDir)).replace(/\.lock$/, '.usage.lock'))
      expect(release).not.toBeNull()
      try { expect(await appendUsage(botDir, line(1))).toBe(true) } finally { release!() }
      expect((await readUsageLines(botDir)).map(l => l.key)).toEqual(['job:j-1'])
    })
  }, 15_000)
})
