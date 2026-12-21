// The front door of pictures (src/pictures/index.ts), on an agent folder in a temp folder.

import { expect, test } from 'bun:test'
import { ownStill, pictureImage, stillType } from '../src/pictures/index.ts'
import { formatPicture, parsePicture } from '../src/pictures/view.ts'
import { mkdtempSync } from './tmp.ts'

test('an agent without a picture has none, and that is not an error', async () => {
  const dir = mkdtempSync('/tmp/pictures-door-')
  expect([await pictureImage(dir), await ownStill(dir)]).toEqual([null, null])
})

test('what a file is comes from its bytes', () => {
  expect(stillType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeTruthy()
  expect(stillType(new TextEncoder().encode('<svg onload=alert(1)>'))).toBe(null)
})

test('a setting reads back as it was written, and one that does not check out is no picture', () => {
  for (const raw of ['avatar', 'image', 'emoji:🌱:teal', 'text:GB:amber']) expect(formatPicture(parsePicture(raw)!)).toBe(raw)
  expect(parsePicture('emoji:🌱')).toBe(null)
})
