// The process table (lib/system/proc.ts): one reader, one walk, for every caller that needs to know
// what a process started.
import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { descendantPids, isDescendantOf, processParents, readProcTable, readProcTableSync } from '../src/lib/system/proc.ts'

needs('ps').describe('readProcTable', () => {
  test('reads this process with its parent, group, start and command', async () => {
    for (const rows of [await readProcTable(), readProcTableSync()]) {
      const me = rows.find(r => r.pid === process.pid)
      expect(me).toBeDefined()
      expect(me!.ppid).toBe(process.ppid)
      expect(me!.pgid).toBeGreaterThan(0)
      expect(me!.stat).not.toBe('')
      expect(Number.isFinite(me!.start)).toBe(true)
      expect(me!.start).toBeLessThanOrEqual(Date.now())
      expect(me!.command).toContain('bun')
    }
  })

  test('a child shows up under its parent', async () => {
    const child = Bun.spawn(['sleep', '5'])
    try {
      const rows = await readProcTable()
      expect(descendantPids(process.pid, rows).has(child.pid)).toBe(true)
      expect(isDescendantOf(child.pid, new Set([process.pid]), await processParents())).toBe(true)
    } finally {
      child.kill()
    }
  })
})

describe('descendantPids', () => {
  test('takes several roots, and leaves them out', () => {
    const rows = [{ pid: 2, ppid: 1 }, { pid: 3, ppid: 2 }, { pid: 5, ppid: 4 }, { pid: 6, ppid: 9 }]
    expect([...descendantPids([1, 4], rows)].sort()).toEqual([2, 3, 5])
  })
})
