// A guard: the temp-folder prefixes that once piled up in the OS temp dir must go through
// tests/tmp.ts (removed after the test file), never node's own mkdtemp.

import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtempSync, removeTempDirs } from './tmp.ts'
import { join } from 'node:path'

const PREFIXES = ['sya-lhowner-', 'syai-lgate-', 'rau-', 'sya-localux-', 'sya-localpk-', 'authcache-']
const NODE_MKDTEMP = /import\s*\{[^}]*\bmkdtemp(Sync)?\b[^}]*\}\s*from\s*'node:fs(\/promises)?'/

test('tests that use the once-leaky temp prefixes make them through tests/tmp.ts', () => {
  const bad: string[] = []
  for (const f of readdirSync(import.meta.dir).filter(n => n.endsWith('.test.ts') && n !== 'temp-prefixes.test.ts')) {
    const src = readFileSync(join(import.meta.dir, f), 'utf8')
    if (PREFIXES.some(p => src.includes(`'${p}`)) && NODE_MKDTEMP.test(src)) bad.push(f)
  }
  expect(bad).toEqual([])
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
