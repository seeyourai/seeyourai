import { expect, test } from 'bun:test'
import { within } from '../src/lib/core/within.ts'

const never = new Promise<string>(() => {})

test('the answer when it is in time, and the other one when it is not', async () => {
  expect(await within(Promise.resolve('read'), 60_000, 'late')).toBe('read')
  expect(await within(never, 1, 'late')).toBe('late')
})

test('with no limit it waits; a failure in time is a failure', async () => {
  expect(await within(Promise.resolve('read'), undefined, 'late')).toBe('read')
  expect(within(Promise.reject(new Error('no')), 60_000, 'late')).rejects.toThrow('no')
})
