// How busy a computer is, in words: one formula for every page (workers/usage-words.ts).
import { expect, test } from 'bun:test'
import type { WorkerInstance } from '../src/ui/api.ts'
import { workerSlotsBusy } from '../src/ui/views/MachinesView.tsx'
import { usageOf } from '../src/workers/usage-words.ts'

const GB = 1024 ** 3
const figures = { memory: { totalBytes: 100 * GB, freeBytes: 10 * GB }, memoryAvailableBytes: 70 * GB, cpuCores: 4, load1: 7 }

test('the line of a worker says the measured CPU, and never more than 100%', () => {
  const line = (more: object) => workerSlotsBusy({ slots: 5, busy: 2, capacity: { auto: true }, info: { ...figures, ...more } } as unknown as WorkerInstance)
  expect(line({ cpuBusy: 0.4 })).toBe('2 of up to 5 running · memory 30% · CPU 40%')
  // An older worker sends its load only: work that waits for a core counts in it.
  expect(line({})).toBe('2 of up to 5 running · memory 30% · CPU 100%')
  expect(workerSlotsBusy({ slots: 2, busy: 1 } as unknown as WorkerInstance)).toBe('1 of 2 running')
  expect(usageOf({ ...figures, memory: { totalBytes: 0, freeBytes: 0 } })).toBeNull()
})
