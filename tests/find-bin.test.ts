// A test run never finds the AI programs of whoever runs it (harness/shared/find-bin.ts), only a stand-in in a temp folder.
// Run: bun test ./tests/find-bin.test.ts
import { afterEach, expect, test } from 'bun:test'
import { chmodSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findHarnessBin } from '../src/harness/index.ts'
import { mkdtempSync } from './tmp.ts'

afterEach(() => { process.env.SEEYOURAI_TEST_SANDBOX = '1' })

test('a program outside the temp folders is not found in a test run, and is found outside one', () => {
  expect(findHarnessBin('sh', '/bin', '/nowhere')).toBeNull()
  delete process.env.SEEYOURAI_TEST_SANDBOX
  expect(findHarnessBin('sh', '/bin', '/nowhere')).toBe('/bin/sh')
})

test('a stand-in in a temp folder is found', () => {
  const dir = mkdtempSync(join(tmpdir(), 'syai-findbin-'))
  writeFileSync(join(dir, 'agy'), '#!/bin/sh\n')
  chmodSync(join(dir, 'agy'), 0o755)
  expect(findHarnessBin('agy', dir, '/nowhere')).toBe(join(dir, 'agy'))
})
