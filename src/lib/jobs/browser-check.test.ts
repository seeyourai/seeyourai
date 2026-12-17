import { expect, test } from 'bun:test'
import { browserJobNote } from './browser-check.ts'

const browser = { executable: '/opt/demo/chrome', readPath: '/opt/demo' }

test('a browser job on a sandbox without ports is told how to preview a build', () => {
  const note = browserJobNote({ browser, trusted: true, platform: 'darwin' })!
  expect(note).toContain('page.route')
  expect(note).toContain('http://preview.invalid/')
  expect(note).toContain('EPERM')
  expect(note).toContain('debugging pipe')
})

test('an untrusted browser job gets the same guidance', () => {
  expect(browserJobNote({ browser, trusted: false, platform: 'linux' })).toContain('preview.invalid')
})

test('a trusted Linux browser job can bind loopback and is not told to avoid servers', () => {
  const note = browserJobNote({ browser, trusted: true, platform: 'linux' })!
  expect(note).toContain('Bind test servers to 127.0.0.1')
  expect(note).not.toContain('preview.invalid')
})

test('a job without a browser gets no browser text', () => {
  expect(browserJobNote({ browser: null, trusted: true, platform: 'darwin' })).toBeUndefined()
})
