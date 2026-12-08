// The memory folder interface: path checks, symlink refusal, atomic replace; and
// the two small machine helpers the talk journal leans on.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { link, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FsMemoryStore, MemoryPathError, MAX_MEMORY_READ_BYTES, memorySegments, MemoryTooLargeError } from '../src/lib/bot/memory-store.ts'
import { machineLockFree, tryMachineLock } from '../src/lib/system/machine-lock.ts'
import { parseMeminfo, parseMemoryPressure } from '../src/lib/system/free-memory.ts'
import { mkdtemp } from './tmp'

let tmp: string
let bot: string
let store: FsMemoryStore
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'syai-mem-'))
  bot = join(tmp, 'bot')
  await mkdir(bot)
  store = new FsMemoryStore(b => (b === 'alphabot' ? bot : undefined))
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('memory store', () => {
  test('round trip in a plain (non-git) folder; memory/ is created; no temp left behind', async () => {
    expect(await store.read('alphabot', 'a.md')).toBeNull()
    await store.write('alphabot', 'a.md', 'one')
    await store.write('alphabot', 'a.md', 'two')
    await store.write('alphabot', 'sub/b.md', 'x')
    expect(await store.read('alphabot', 'a.md')).toBe('two')
    expect(await readFile(join(bot, 'memory', 'sub', 'b.md'), 'utf8')).toBe('x')
    expect((await readdir(join(bot, 'memory'))).sort()).toEqual(['a.md', 'sub'])
  })

  test('moving a file out and back in never replaces anything', async () => {
    await store.write('alphabot', 'sub/a.md', 'one')
    await store.moveOut('alphabot', 'sub/a.md', join(tmp, 'kept.md'))
    expect(await store.read('alphabot', 'sub/a.md')).toBeNull()
    expect(await readFile(join(tmp, 'kept.md'), 'utf8')).toBe('one')
    await store.write('alphabot', 'sub/a.md', 'two')
    await expect(store.moveOut('alphabot', 'sub/a.md', join(tmp, 'kept.md'))).rejects.toThrow(MemoryPathError)
    await expect(store.moveIn('alphabot', join(tmp, 'kept.md'), 'sub/a.md')).rejects.toThrow(MemoryPathError)
    await store.moveIn('alphabot', join(tmp, 'kept.md'), 'sub/b.md')
    expect([await store.read('alphabot', 'sub/a.md'), await store.read('alphabot', 'sub/b.md')]).toEqual(['two', 'one'])
    await symlink(join(bot, 'memory', 'sub', 'a.md'), join(bot, 'memory', 'link.md'))
    await expect(store.moveOut('alphabot', 'link.md', join(tmp, 'x.md'))).rejects.toThrow(MemoryPathError)
    await expect(store.moveOut('alphabot', 'gone.md', join(tmp, 'x.md'))).rejects.toThrow()
  })

  test('paths that leave the folder, dotfiles and odd segments are refused', async () => {
    for (const p of ['../x', 'a/../b', '/etc/hosts', '', 'a//b', '.env', 'a/.git', 'a\\b', 'a\0b', '~/x', 'a b']) {
      expect(() => memorySegments(p)).toThrow(MemoryPathError)
      await expect(store.write('alphabot', p, 'x')).rejects.toThrow(MemoryPathError)
    }
    await expect(store.read('otherbot', 'a.md')).rejects.toThrow(MemoryPathError)
  })

  test('a symlinked memory folder, sub-folder or file is refused, both ways', async () => {
    const outside = join(tmp, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'a.md'), 'SECRET')
    await symlink(outside, join(bot, 'memory'))
    await expect(store.read('alphabot', 'a.md')).rejects.toThrow(MemoryPathError)
    await expect(store.write('alphabot', 'a.md', 'x')).rejects.toThrow(MemoryPathError)
    await rm(join(bot, 'memory'))

    await mkdir(join(bot, 'memory'))
    await symlink(outside, join(bot, 'memory', 'sub'))
    await expect(store.write('alphabot', 'sub/a.md', 'x')).rejects.toThrow(MemoryPathError)
    await symlink(join(outside, 'a.md'), join(bot, 'memory', 'a.md'))
    await expect(store.read('alphabot', 'a.md')).rejects.toThrow(MemoryPathError)
    await expect(store.write('alphabot', 'a.md', 'x')).rejects.toThrow(MemoryPathError)
    await link(join(outside, 'a.md'), join(bot, 'memory', 'hard.md'))
    await expect(store.read('alphabot', 'hard.md')).rejects.toThrow(MemoryPathError)
    await mkdir(join(bot, 'memory', 'dir.md'))
    await expect(store.write('alphabot', 'dir.md', 'x')).rejects.toThrow(MemoryPathError)
    expect(await readFile(join(outside, 'a.md'), 'utf8')).toBe('SECRET')
  })

  test('a BOT_DIR that is itself reached through a symlink is fine', async () => {
    const alias = join(tmp, 'alias')
    await symlink(bot, alias)
    const s = new FsMemoryStore(() => alias)
    await s.write('alphabot', 'a.md', 'x')
    expect(await readFile(join(bot, 'memory', 'a.md'), 'utf8')).toBe('x')
  })

  test('a file too big to read whole is an error, never a partial read; nor can one be written', async () => {
    await mkdir(join(bot, 'memory'))
    await writeFile(join(bot, 'memory', 'a.md'), 'x'.repeat(MAX_MEMORY_READ_BYTES))
    expect((await store.read('alphabot', 'a.md'))!.length).toBe(MAX_MEMORY_READ_BYTES)
    await writeFile(join(bot, 'memory', 'a.md'), 'x'.repeat(MAX_MEMORY_READ_BYTES + 1))
    await expect(store.read('alphabot', 'a.md')).rejects.toThrow(MemoryTooLargeError)
    await expect(store.write('alphabot', 'b.md', 'é'.repeat(MAX_MEMORY_READ_BYTES / 2 + 1))).rejects.toThrow(MemoryTooLargeError)
    expect(await readdir(join(bot, 'memory'))).toEqual(['a.md'])
  })

  test('list: names only, no dotfiles; missing is empty; a symlinked folder is refused', async () => {
    expect(await store.list('alphabot', 'sub')).toEqual([])
    await store.write('alphabot', 'sub/b.md', 'x')
    await store.write('alphabot', 'sub/a.md', 'x')
    await writeFile(join(bot, 'memory', 'sub', '.hidden'), 'x')
    expect(await store.list('alphabot', 'sub')).toEqual(['a.md', 'b.md'])
    await symlink(tmp, join(bot, 'memory', 'ln'))
    await expect(store.list('alphabot', 'ln')).rejects.toThrow(MemoryPathError)
    await expect(store.list('alphabot', '..')).rejects.toThrow(MemoryPathError)
  })
})

describe('machine lock', () => {
  test('held once; free again after release', () => {
    const p = join(tmp, 'locks', 'x.lock')
    const release = tryMachineLock(p)!
    expect(release).not.toBeNull()
    expect(tryMachineLock(p)).toBeNull()
    expect(machineLockFree(p)).toBe(false)
    release()
    release()
    expect(machineLockFree(p)).toBe(true)
  })

  test('another process holding it blocks us, and SIGKILL frees it (no stale lock)', async () => {
    const p = join(tmp, 'x.lock')
    const mod = join(import.meta.dir, '..', 'src', 'lib', 'system', 'machine-lock.ts')
    const child = Bun.spawn(
      [process.execPath, '-e', `import { tryMachineLock } from ${JSON.stringify(mod)}; console.log(tryMachineLock(${JSON.stringify(p)}) ? 'held' : 'no'); setInterval(() => {}, 1000)`],
      { stdout: 'pipe', stderr: 'ignore' },
    )
    const reader = child.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('held')
    expect(tryMachineLock(p)).toBeNull()
    child.kill('SIGKILL')
    await child.exited
    const release = tryMachineLock(p)
    expect(release).not.toBeNull()
    release!()
  })
})

test('free memory parsing: macOS and Linux, unknown is null', () => {
  expect(parseMemoryPressure('System-wide memory free percentage: 69%')).toBe(69)
  expect(parseMemoryPressure('nope')).toBeNull()
  expect(parseMeminfo('MemTotal:       16000000 kB\nMemFree: 1 kB\nMemAvailable:    4000000 kB\n')).toBe(25)
  expect(parseMeminfo('')).toBeNull()
})
