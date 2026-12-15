// The temp-folder helpers (tests/tmp.ts): a folder goes once a later test file starts, never
// while the file that made it is still running (preload.ts calls this before every test).

import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, removeEarlierFilesTempDirs } from './tmp.ts'

const atLoad = mkdtempSync(join(tmpdir(), 'syai-tmp-load-'))

test("the running file's folders stay, even the ones it made while loading", () => {
  const mine = mkdtempSync(join(tmpdir(), 'syai-tmp-mine-'))
  removeEarlierFilesTempDirs(Bun.main)
  removeEarlierFilesTempDirs()
  expect(existsSync(atLoad)).toBe(true)
  expect(existsSync(mine)).toBe(true)
})

test('when the next file starts, the folders of the files before it go', () => {
  const mine = mkdtempSync(join(tmpdir(), 'syai-tmp-mine-'))
  removeEarlierFilesTempDirs(join(tmpdir(), 'demo-next.test.ts'))
  expect(existsSync(atLoad)).toBe(false)
  expect(existsSync(mine)).toBe(false)
  // Back in this file: what it makes now stays until a later file starts.
  removeEarlierFilesTempDirs(Bun.main)
  const after = mkdtempSync(join(tmpdir(), 'syai-tmp-after-'))
  removeEarlierFilesTempDirs(Bun.main)
  expect(existsSync(after)).toBe(true)
})
