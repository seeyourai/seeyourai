import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { typesMessages } from '../src/lib/core/typed-delivery.ts'
import { mkdtempSync } from './tmp'

test('this checkout types messages, an older one (src/screen/inject.ts) does too, and one with neither does not', () => {
  expect(typesMessages(join(import.meta.dir, '..'))).toBe(true)
  const old = mkdtempSync('typed-old-')
  expect(typesMessages(old)).toBe(false)
  const file = join(old, 'src', 'commands', 'inject.ts')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '')
  expect(typesMessages(old)).toBe(true)
})
