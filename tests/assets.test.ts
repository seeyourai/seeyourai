// One place answers "where is the harness's file X": the checkout, or the copy built into a
// binary, written out to <home>/runtime/<build>/ when a real path is needed.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assets, compiledBinary, createAssets, EMBEDDED_PATHS, launcherOf, SOURCE_ROOT, writeOut, type EmbeddedAssets } from '../src/lib/core/assets.ts'
import { resolveHarnessRoot } from '../src/lib/core/harness-root.ts'
import { TALK_SDK_CSS } from '../src/commands/static-routes.ts'
import { mkdtempSync } from './tmp'

let dir: string
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-assets-'))) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A binary's files: real files standing in for the ones inside it. */
function embedded(files: Record<string, string>, executable: string[] = []): EmbeddedAssets {
  const inside = join(dir, 'bunfs')
  const map: Record<string, string> = {}
  for (const [rel, body] of Object.entries(files)) {
    const at = join(inside, rel.replace(/\//g, '_'))
    mkdirSync(inside, { recursive: true })
    writeFileSync(at, body)
    map[rel] = at
  }
  return { version: '2026.12.1', build: '2026.12.1-abc', files: map, executable }
}

describe('from a checkout', () => {
  test('every path is the file in the checkout, and nothing is written', () => {
    const a = createAssets({ embedded: null, sourceRoot: SOURCE_ROOT, home: () => join(dir, 'home') })
    expect(a.root()).toBe(SOURCE_ROOT)
    expect(a.path('src/ui/styles.css')).toBe(join(SOURCE_ROOT, 'src/ui/styles.css'))
    expect(a.has('src/ui/styles.css')).toBe(true)
    expect(a.has('ui-bundle/next.js')).toBe(false) // built on request instead
    expect(a.build()).toBeNull()
    expect(existsSync(join(dir, 'home'))).toBe(false)
  })

  test('this process is not a binary: the launcher is the harness folder\'s', () => {
    expect(compiledBinary()).toBeNull()
    expect(launcherOf('/opt/h')).toBe('/opt/h/bin/seeyourai')
    expect(assets().build()).toBeNull()
  })

  test('everything a binary must carry is in the checkout', () => {
    for (const rel of EMBEDDED_PATHS) expect(existsSync(join(SOURCE_ROOT, rel))).toBe(true)
  })

  test('every file read through assets() is one a binary carries', () => {
    const src = join(SOURCE_ROOT, 'src')
    const read = new Set<string>()
    for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(f) || f.startsWith('ui/')) continue
      for (const m of readFileSync(join(src, f), 'utf8').matchAll(/assets\(\)\.(?:path|read|has)\('([^'$`]+)'\)/g)) read.add(m[1]!)
    }
    read.add(TALK_SDK_CSS) // through a constant
    for (const ui of ['styles.css', 'sw.js', 'icon.svg']) read.add(`src/ui/${ui}`) // static-routes' uiFile
    expect(read.size).toBeGreaterThanOrEqual(5)
    for (const rel of read) expect(EMBEDDED_PATHS.some(p => rel === p || rel.startsWith(`${p}/`))).toBe(true)
  })
})

describe('from a binary', () => {
  test('reads come from inside it; a real path writes everything out once, in the checkout\'s layout', async () => {
    const e = embedded({ 'VERSION': 'x\n', 'src/lib/voice/kokoro-worker.py': 'print(1)\n', '.agents/skills/a/run.sh': '#!/bin/sh\n' }, ['.agents/skills/a/run.sh'])
    const home = join(dir, 'home')
    const a = createAssets({ embedded: e, home: () => home })
    expect(await a.read('VERSION')).toBe('x\n')
    expect(existsSync(home)).toBe(false) // reading needs no copy
    expect(a.has('src/lib/voice/kokoro-worker.py')).toBe(true)
    expect(a.has('src/cli.ts')).toBe(false)
    await expect(a.read('nope')).rejects.toThrow('not in this build')

    const worker = a.path('src/lib/voice/kokoro-worker.py')
    expect(worker).toBe(join(home, 'runtime', '2026.12.1-abc', 'src/lib/voice/kokoro-worker.py'))
    expect(readFileSync(worker, 'utf8')).toBe('print(1)\n')
    expect(statSync(join(home, 'runtime', '2026.12.1-abc', '.agents/skills/a/run.sh')).mode & 0o111).not.toBe(0)
    expect(readdirSync(join(home, 'runtime')).sort()).toEqual(['2026.12.1-abc', 'current']) // no half-written folder left
    expect(a.root()).toBe(join(home, 'runtime', '2026.12.1-abc'))
  })

  test('a folder already written out is used as it is', () => {
    const e = embedded({ 'VERSION': 'new\n' })
    const at = join(dir, 'home', 'runtime', e.build)
    mkdirSync(at, { recursive: true })
    writeFileSync(join(at, 'VERSION'), 'already\n')
    writeFileSync(join(at, '.complete'), '')
    expect(writeOut(e, join(dir, 'home'))).toBe(at)
    expect(readFileSync(join(at, 'VERSION'), 'utf8')).toBe('already\n')
  })

  test('a half-written folder (no .complete) is replaced', () => {
    const e = embedded({ 'VERSION': 'whole\n' })
    const at = join(dir, 'home', 'runtime', e.build)
    mkdirSync(at, { recursive: true })
    writeFileSync(join(at, 'stray'), '')
    writeOut(e, join(dir, 'home'))
    expect(readFileSync(join(at, 'VERSION'), 'utf8')).toBe('whole\n')
    expect(existsSync(join(at, 'stray'))).toBe(false)
  })

  test('the harness folder of a binary is its runtime folder', async () => {
    const scriptPath = '/$bunfs/root/seeyourai'
    expect(await resolveHarnessRoot({ scriptPath, execPath: '/usr/local/bin/seeyourai', env: {}, runtime: () => '/home/me/.seeyourai/runtime/b' })).toBe('/home/me/.seeyourai/runtime/b')
    // From source, the runtime folder is not asked for.
    expect(await resolveHarnessRoot({ scriptPath: join(SOURCE_ROOT, 'src/cli/context.ts'), execPath: process.execPath, env: {}, runtime: () => { throw new Error('asked') } })).not.toContain('runtime')
  })
})
