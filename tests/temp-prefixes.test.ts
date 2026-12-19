// A guard: tests make their temp folders through tests/tmp.ts (removed after the test file), never with node's own
// mkdtemp. Left behind they fill the disk: a child started with such a folder as HOME also leaves a 7 MB Bun cache in it.

import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtempSync, removeTempDirs } from './tmp.ts'
import { join } from 'node:path'

/** The helper itself, and the two files it and the preload need before it exists. */
const OWN = ['tmp.ts', 'preload.ts', 'own-tmux.ts']
const NODE_IMPORT = /import\s*\{[^}]*\bmkdtemp(?:Sync)?\b[^}]*\}\s*from\s*['"](?:node:)?fs(?:\/promises)?['"]/
const NODE_DYNAMIC = /\{[^}]*\bmkdtemp(?:Sync)?\b[^}]*\}\s*=\s*(?:await import|require)\(['"](?:node:)?fs(?:\/promises)?['"]\)/
const NODE_MEMBER = /\b(?:fs|fsp|nodeFs|promises)\.mkdtemp/
const PID_FOLDER = /join\(tmpdir\(\),\s*`[^`]*\$\{(?:process\.pid|Date\.now)/
const leaks = (src: string): boolean => [NODE_IMPORT, NODE_DYNAMIC, NODE_MEMBER, PID_FOLDER].some(re => re.test(src))

test('every test file makes its temp folders through tests/tmp.ts', () => {
  const files = (readdirSync(import.meta.dir, { recursive: true }) as string[]).filter(n => /\.tsx?$/.test(n) && n !== 'temp-prefixes.test.ts' && !OWN.includes(n))
  expect(files.length).toBeGreaterThan(500)
  expect(files.filter(f => leaks(readFileSync(join(import.meta.dir, f), 'utf8')))).toEqual([])
})

test('the guard knows the ways around tests/tmp.ts, and leaves the right way alone', () => {
  for (const bad of [
    "import { mkdtemp, rm } from 'node:fs/promises'", "import { mkdirSync,\n  mkdtempSync } from 'fs'",
    "const { mkdtemp, rm } = await import('node:fs/promises')", 'fs.mkdtempSync(x)', 'join(tmpdir(), `x-${process.pid}`)',
  ]) expect([bad, leaks(bad)]).toEqual([bad, true])
  for (const ok of ["import { mkdtemp } from './tmp.ts'\nimport { rm } from 'node:fs/promises'", "const { mkdtemp } = await import('./tmp.ts')"]) expect([ok, leaks(ok)]).toEqual([ok, false])
})

test("the media tool's microphone file lives in one reused folder, not a new one per launch", () => {
  const src = readFileSync(join(import.meta.dir, '..', 'tools', 'media', 'lib', 'browser.ts'), 'utf8')
  expect(src).not.toMatch(/mkdtemp/)
})

test('markers the auth store keeps beside a test folder go with it', () => {
  const d = mkdtempSync(join(tmpdir(), 'sya-side-'))
  writeFileSync(`${d}.enforced`, '')
  writeFileSync(`${d}.profile`, 'home')
  removeTempDirs()
  expect([existsSync(d), existsSync(`${d}.enforced`), existsSync(`${d}.profile`)]).toEqual([false, false, false])
})
