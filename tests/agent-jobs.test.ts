import { describe, expect, test } from 'bun:test'
import { titleOf, jobListOf, jobsRunningText, jobWhereLine, runningJobsByAgent } from '../src/ui/agent-jobs.ts'
import type { RunRecordJob } from '../src/lib/jobs/run-record.ts'

const job = (o: Partial<RunRecordJob>): RunRecordJob => ({ id: 'j-1', worker: 'demo-host', status: 'running', createdAt: 1000, agent: 'helperbot', ...o })

describe('runningJobsByAgent', () => {
  test('a running job on a worker is counted with its card and place', () => {
    const m = runningJobsByAgent([job({ card: { bot: 'helperbot', id: 'HELP-7' }, startedAt: 5000 })])
    expect(m.get('helperbot')).toEqual([{ id: 'j-1', cardId: 'HELP-7', label: 'HELP-7', title: null, where: 'demo-host', worker: 'demo-host', since: 5000 }])
  })
  test('a local job says this computer; one with no card says Job', () => {
    const l = runningJobsByAgent([job({ worker: 'this-computer', status: 'claimed', claimedAt: 2000 })]).get('helperbot')!
    expect(l[0]).toMatchObject({ where: 'this computer', label: 'Job', cardId: null, since: 2000 })
  })
  test('a finished job and a queued job are not counted', () => {
    const m = runningJobsByAgent([job({ id: 'a', outcome: 'done' }), job({ id: 'b', status: 'done' }), job({ id: 'c', status: 'queued' })])
    expect(m.size).toBe(0)
  })
  test('empty and unread give nothing; jobs group by agent, oldest first', () => {
    expect(runningJobsByAgent([]).size).toBe(0)
    expect(runningJobsByAgent(null).size).toBe(0)
    const m = runningJobsByAgent([job({ id: 'a', agent: 'gardenbot', createdAt: 9 }), job({ id: 'b', createdAt: 8 }), job({ id: 'c', createdAt: 7 })])
    expect(m.get('helperbot')!.map(j => j.id)).toEqual(['c', 'b'])
    expect(m.get('gardenbot')!.length).toBe(1)
  })
})

describe('words and list', () => {
  test('singular and plural', () => {
    expect(jobsRunningText(1)).toBe('1 job running')
    expect(jobsRunningText(3)).toBe('3 jobs running')
  })
  test('where and how long', () => {
    expect(jobWhereLine({ id: 'x', cardId: null, label: 'Job', title: null, where: 'demo-host', worker: 'demo-host', since: 0 }, 12 * 60_000)).toBe('on demo-host · 12m')
    expect(jobWhereLine({ id: 'x', cardId: null, label: 'Job', title: null, where: 'this computer', worker: 'this-computer', since: 0 }, 5000)).toBe('on this computer · 5s')
  })
  test('at most 20 lines, the rest counted', () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: `j${i}`, cardId: null, label: 'Job', title: null, where: 'demo-host', worker: 'demo-host', since: i }))
    const l = jobListOf('helperbot', many)
    expect(l.shown.length).toBe(20)
    expect(l.more).toBe(3)
    expect(l.boardHref).toContain('helperbot')
  })
})

test('a clone is not counted as a job, and a job line carries the start of its prompt', () => {
  const base = { worker: 'demo-linux', status: 'running', createdAt: 1, agent: 'helperbot' }
  const m = runningJobsByAgent([
    { ...base, id: 'j-clone', instance: 'i-1' } as never,
    { ...base, id: 'j-real', card: { bot: 'helperbot', id: 'HELP-3' }, prompt: 'Build HELP-3 in the garden repo.\n\nWater the sunny beds every morning.' } as never,
  ])
  expect(m.get('helperbot')!.map(j => j.id)).toEqual(['j-real'])
  expect(m.get('helperbot')![0]!.title).toBe('Water the sunny beds every morning.')
  expect(titleOf(undefined)).toBeNull()
  expect(titleOf('x'.repeat(100))!.length).toBe(80)
})

describe('clones are left out', () => {
  const base = { worker: 'demo-linux', status: 'running', createdAt: 1, agent: 'helperbot' }
  test('each way a job marks itself a clone is not counted', () => {
    const m = runningJobsByAgent([
      { ...base, id: 'a', instance: 'i-0000abcd' } as never,
      { ...base, id: 'b', clone: { id: 'i-0000abcd' } } as never,
      { ...base, id: 'c', interactive: true } as never,
    ])
    expect(m.size).toBe(0)
  })
  test('1 clone and 2 work jobs read "2 jobs running"', () => {
    const m = runningJobsByAgent([
      { ...base, id: 'a', instance: 'i-0000abcd' } as never,
      { ...base, id: 'b' } as never,
      { ...base, id: 'c', interactive: false } as never,
    ])
    expect(jobsRunningText(m.get('helperbot')!.length)).toBe('2 jobs running')
  })
})
