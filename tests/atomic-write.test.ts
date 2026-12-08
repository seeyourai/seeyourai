import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmod, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic, writeFileAtomicSync } from '../src/lib/core/atomic-write.ts'
import { mkdtemp } from './tmp'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'syai-atomic-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

test('writers racing on one file each finish whole, and leave no temp file', async () => {
  const f = join(dir, 'state.json')
  const texts = Array.from({ length: 20 }, (_, i) => String(i).repeat(10_000))
  await Promise.all(texts.map(t => writeFileAtomic(f, t, { mode: 0o600 })))
  expect(texts).toContain(await readFile(f, 'utf8'))
  expect(await readdir(dir)).toEqual(['state.json'])
  expect((await stat(f)).mode & 0o777).toBe(0o600)
})

test('a failed write leaves the old file and no temp file', async () => {
  const f = join(dir, 'a')
  writeFileAtomicSync(f, 'old')
  await chmod(dir, 0o555) // the temp file beside the target cannot be created
  try {
    await expect(writeFileAtomic(f, 'new')).rejects.toThrow()
    expect(() => writeFileAtomicSync(f, 'new')).toThrow()
  } finally {
    await chmod(dir, 0o755)
  }
  expect(await readFile(f, 'utf8')).toBe('old')
  expect(await readdir(dir)).toEqual(['a'])
})

test('a failed rename removes its temp file and leaves the target as it was', async () => {
  const target = join(dir, 'taken')
  await mkdir(join(target, 'inside'), { recursive: true }) // a non-empty folder: rename onto it fails
  await expect(writeFileAtomic(target, 'x')).rejects.toThrow()
  expect(() => writeFileAtomicSync(target, 'x')).toThrow()
  expect(await readdir(dir)).toEqual(['taken'])
  expect(await readdir(target)).toEqual(['inside'])
})
