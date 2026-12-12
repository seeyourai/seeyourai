import { test, expect } from 'bun:test'
import { composerIdle, composerLocked, composerReduce, sendingLabel } from '../src/ui/chat-composer-state.ts'

test('idle -> sending locks the composer and counts the images', () => {
  const s = composerReduce(composerIdle, { type: 'send', images: 3, files: 0 })
  expect(composerLocked(s)).toBe(true)
  expect(sendingLabel(s)).toBe('Sending 3 images…')
  expect(sendingLabel(composerReduce(composerIdle, { type: 'send', images: 1, files: 0 }))).toBe('Sending 1 image…')
  expect(sendingLabel(composerReduce(composerIdle, { type: 'send', images: 1, files: 1 }))).toBe('Sending 2 files…')
})

test('sent returns to idle with no error', () => {
  const s = composerReduce(composerReduce(composerIdle, { type: 'send', images: 2, files: 0 }), { type: 'sent' })
  expect(s).toEqual(composerIdle)
  expect(composerLocked(s)).toBe(false)
  expect(sendingLabel(s)).toBe('')
})

test('failed unlocks and keeps the error', () => {
  const s = composerReduce(composerReduce(composerIdle, { type: 'send', images: 2, files: 0 }), { type: 'failed', error: 'boom' })
  expect(s).toEqual({ phase: 'idle', error: 'boom' })
  expect(composerLocked(s)).toBe(false)
})

test('a second send while sending is ignored; sent/failed while idle are ignored', () => {
  const a = composerReduce(composerIdle, { type: 'send', images: 2, files: 0 })
  expect(composerReduce(a, { type: 'send', images: 9, files: 0 })).toBe(a)
  expect(composerReduce(composerIdle, { type: 'sent' })).toBe(composerIdle)
  expect(composerReduce(composerIdle, { type: 'failed', error: 'x' })).toBe(composerIdle)
})

test('a text-only send has a plain label', () => {
  expect(sendingLabel(composerReduce(composerIdle, { type: 'send', images: 0, files: 0 }))).toBe('Sending…')
})
