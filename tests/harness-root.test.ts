import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findHarnessRootFrom, isCompiledPath, resolveHarnessRoot } from '../src/lib/core/harness-root.ts'
import { mkdtemp } from './tmp'

let base: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-root-'))
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('findHarnessRootFrom', () => {
  test('finds the nearest ancestor holding VERSION', async () => {
    const root = join(base, 'harness')
    const deep = join(root, 'src', 'commands')
    await mkdir(deep, { recursive: true })
    await writeFile(join(root, 'VERSION'), '0.1.0\n')
    expect(await findHarnessRootFrom(deep)).toBe(root)
    expect(await findHarnessRootFrom(root)).toBe(root)
  })

  test('returns null when no VERSION exists up the chain', async () => {
    const deep = join(base, 'a', 'b')
    await mkdir(deep, { recursive: true })
    expect(await findHarnessRootFrom(deep, 3)).toBeNull()
  })
})

describe('isCompiledPath', () => {
  test('recognizes the $bunfs virtual root', () => {
    expect(isCompiledPath('/$bunfs/root/cli.ts')).toBe(true)
    expect(isCompiledPath('/Users/x/harness/v2/src/cli.ts')).toBe(false)
    // As import.meta.url names the same file: seen as "not compiled", the tick started its checks from a source file that is not there.
    expect(isCompiledPath('file:///$bunfs/root/cli.ts')).toBe(true)
    expect(isCompiledPath('file:///srv/harness/src/cli.ts')).toBe(false)
  })
})

describe('resolveHarnessRoot', () => {
  test('SEEYOURAI_ROOT override always wins (with tilde expansion)', async () => {
    const r = await resolveHarnessRoot({
      scriptPath: '/whatever/src/cli.ts',
      execPath: '/usr/bin/bun',
      env: { SEEYOURAI_ROOT: '/explicit/root' },
    })
    expect(r).toBe('/explicit/root')
  })

  test('dev (real script path): walks up from the script to VERSION', async () => {
    const root = join(base, 'checkout')
    await mkdir(join(root, 'v2', 'src'), { recursive: true })
    await writeFile(join(root, 'VERSION'), '9\n')
    const r = await resolveHarnessRoot({
      scriptPath: join(root, 'v2', 'src', 'cli.ts'),
      execPath: '/opt/homebrew/bin/bun',
      env: {},
    })
    expect(r).toBe(root)
  })

  test('compiled ($bunfs script): resolves from the real executable in the tree', async () => {
    const tree = join(base, 'install', 'current')
    await mkdir(tree, { recursive: true })
    await writeFile(join(tree, 'VERSION'), '9\n')
    const binary = join(tree, 'seeyourai')
    await writeFile(binary, '#!binary\n')
    const r = await resolveHarnessRoot({
      scriptPath: '/$bunfs/root/cli.ts',
      execPath: binary,
      env: {},
    })
    // realpath is applied to execPath, so compare against the resolved tree
    // (macOS maps /var → /private/var under the temp dir).
    expect(r).toBe(await realpath(tree))
  })
})
