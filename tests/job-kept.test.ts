// A job's checkout kept when its commits could not be sent (src/workers/workspace.ts): moved, stamped, bounded.
import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepJobDir, keptRoot, pruneKept } from '../src/workers/workspace.ts'
import { mkdtemp } from './tmp.ts'

const DAY = 24 * 60 * 60 * 1000
async function home() {
  const h = await mkdtemp(join(tmpdir(), 'syai-kept-'))
  await mkdir(join(h, 'jobs'), { recursive: true })
  return h
}
const job = async (h: string, id: string) => { await mkdir(join(h, 'jobs', id)); await writeFile(join(h, 'jobs', id, 'work.txt'), id) }

describe('keeping a checkout', () => {
  test('moves the folder to .kept, and it is no longer a job folder', async () => {
    const h = await home()
    await job(h, 'j-aaaaaaaaaa')
    const k = await keepJobDir(h, 'j-aaaaaaaaaa', [])
    expect(k.kept).toBe(true)
    expect(await readdir(keptRoot(h))).toEqual(['j-aaaaaaaaaa'])
    expect(await readdir(join(h, 'jobs'))).toEqual(['.kept'])
  })
  test('a folder of the same job that is kept already is never replaced: both are kept, each with its own time', async () => {
    const h = await home()
    const t0 = Date.now()
    const id = 'j-aaaaaaaaaa'
    await job(h, id)
    await keepJobDir(h, id, [], undefined, () => t0 - 2 * DAY)
    await mkdir(join(h, 'jobs', id))
    await writeFile(join(h, 'jobs', id, 'second.txt'), 'x')
    const k = await keepJobDir(h, id, [], undefined, () => t0)
    expect(k).toMatchObject({ kept: true, dir: expect.stringMatching(/\/\.kept\/j-aaaaaaaaaa$/) })
    expect(await readdir(join(keptRoot(h), id))).toEqual(['second.txt'])
    expect(await readdir(join(keptRoot(h), `${id}old1`))).toEqual(['work.txt'])
    expect(await readdir(join(h, 'jobs'))).toEqual(['.kept'])
    // The older one goes when its own time is up.
    expect(await pruneKept(h, [], { now: t0 + 1.5 * DAY })).toEqual([`${id}old1`])
    expect(await readdir(keptRoot(h))).toEqual([id])
  })
  test('something else at the kept name is not touched, and the job folder stays where it is', async () => {
    const h = await home()
    await job(h, 'j-aaaaaaaaaa')
    await mkdir(keptRoot(h))
    await writeFile(join(keptRoot(h), 'j-aaaaaaaaaa'), 'a file')
    expect((await keepJobDir(h, 'j-aaaaaaaaaa', [])).kept).toBe(false)
    expect(await readdir(keptRoot(h))).toEqual(['j-aaaaaaaaaa'])
    expect(await readdir(join(h, 'jobs', 'j-aaaaaaaaaa'))).toEqual(['work.txt'])
  })
  test('at most 5 are kept: the oldest go first; past 3 days goes too', async () => {
    const h = await home()
    let t = Date.now() - 2 * DAY
    for (let i = 0; i < 7; i++) {
      const id = `j-bbbbbbbbb${i}`
      await job(h, id)
      expect((await keepJobDir(h, id, [], undefined, () => (t += 1000))).kept).toBe(true)
    }
    expect((await readdir(keptRoot(h))).sort()).toEqual(['j-bbbbbbbbb2', 'j-bbbbbbbbb3', 'j-bbbbbbbbb4', 'j-bbbbbbbbb5', 'j-bbbbbbbbb6'])
    const gone = await pruneKept(h, [], { now: t + 2 * DAY + 2 * DAY })
    expect(gone.length).toBe(5)
    expect(await readdir(keptRoot(h))).toEqual([])
  })
  test('an agent folder is never moved', async () => {
    const h = await home()
    await job(h, 'j-cccccccccc')
    const k = await keepJobDir(h, 'j-cccccccccc', [join(h, 'jobs', 'j-cccccccccc')])
    expect(k.kept).toBe(false)
  })
})
