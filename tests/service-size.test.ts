// The dashboard service of a large, long-used install stays small. The real service runs on an invented machine with 3,260 kept jobs
// (tools/perf/daemon-busy.ts) with every page open at once, and may hold no more than its budget at any moment.
// The bounds are on memory only, never on time, so a busy computer does not fail this. Measured when written: a peak of about
// 230 MB, and 85 MB of heap left. With every record kept whole: 605 MB and 266 MB.
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { MEMORY_BUDGET } from '../src/lib/system/own-memory.ts'

test('3,260 kept jobs and every page open: under the memory budget, and little of it kept', async () => {
  const p = Bun.spawn([process.execPath, 'tools/perf/daemon-busy.ts', '--json', '--only', 'usage', '--seconds', '3', '--jobs', '3260', '--running', '22', '--record-kb', '32', '--log-kb', '100', '--bundle-kb', '1'], {
    cwd: join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe',
  })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  expect(await p.exited, err.slice(-2000)).toBe(0)
  const [w] = JSON.parse(out.trim().split('\n').at(-1)!) as { mem: { peak: number }; heap: { after: number } }[]
  expect(w!.mem.peak * 1e6).toBeLessThan(MEMORY_BUDGET)
  expect(w!.heap.after).toBeLessThan(150)
}, 180_000)
