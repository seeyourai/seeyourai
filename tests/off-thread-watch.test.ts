// The dashboard never calls fs.watch on its own thread (lib/core/off-thread-watch.ts): on macOS one
// call can wait seconds for fseventsd, and with ~75 board watches plus two per open chat that held
// every request, a chat opening included, for over a minute (tools/perf/chat-open.ts).

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdtempSync } from './tmp.ts'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { offThreadWatchCount, watchOffThread } from '../src/lib/core/off-thread-watch.ts'

const ROOT = join(import.meta.dir, '..')

describe('watchOffThread', () => {
  test('starting and closing many watches returns at once (the slow part is on the worker)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-otw-'))
    try {
      const before = offThreadWatchCount()
      const t = performance.now()
      const hs = Array.from({ length: 100 }, () => watchOffThread(dir, () => {}))
      for (const h of hs) h.close()
      // A real fs.watch per call on this thread took 0.5-20 s each on a busy Mac.
      expect(performance.now() - t).toBeLessThan(500)
      expect(offThreadWatchCount()).toBe(before)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a path that cannot be watched says so, and is no longer counted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-otw-'))
    try {
      const failed = await new Promise<string>((resolve, reject) => {
        watchOffThread(join(dir, 'missing'), () => reject(new Error('no change expected')), { onFail: resolve })
        setTimeout(() => reject(new Error('no answer from the watch thread')), 15_000).unref()
      })
      expect(failed).toContain('missing')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20_000)

  needs('fs-watch').test('a change in the folder comes back to this thread', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-otw-'))
    let h: { close(): void } | undefined
    try {
      const seen = new Promise<string | null>(resolve => { h = watchOffThread(dir, resolve) })
      // The watch starts on the other thread: keep writing until it has seen one.
      const writer = setInterval(() => writeFileSync(join(dir, 'card.md'), String(Date.now())), 200)
      const name = await Promise.race([seen, new Promise<'timeout'>(r => setTimeout(() => r('timeout'), 45_000).unref())])
      clearInterval(writer)
      expect(name === null || name === 'card.md').toBe(true)
    } finally {
      h?.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 50_000)
})

test('the board watcher, the chat feed and the chat socket do not call fs.watch themselves', () => {
  for (const f of ['src/board/watch.ts', 'src/chat/feed.ts', 'src/chat/ws.ts']) {
    const src = readFileSync(join(ROOT, f), 'utf8')
    expect({ f, imports: /import\s*\{[^}]*\bwatch\b[^}]*\}\s*from\s*'node:fs'/.test(src) }).toEqual({ f, imports: false })
    expect(src).toContain('watchOffThread')
  }
})
