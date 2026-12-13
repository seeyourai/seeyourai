import { describe, expect, test } from 'bun:test'
import { jobListOf, jobsRunningText, jobWhereLine, runningJobsByAgent } from '../src/ui/agent-jobs.ts'
import type { RunRecordJob } from '../src/lib/jobs/run-record.ts'

const job = (o: Partial<RunRecordJob>): RunRecordJob => ({ id: 'j-1', worker: 'demo-host', status: 'running', createdAt: 1000, agent: 'helperbot', ...o })

describe('runningJobsByAgent', () => {
  test('a running job on a worker is counted with its card and place', () => {
    const m = runningJobsByAgent([job({ card: { bot: 'helperbot', id: 'HELP-7' }, startedAt: 5000 })])
    expect(m.get('helperbot')).toEqual([{ id: 'j-1', cardId: 'HELP-7', label: 'HELP-7', where: 'demo-host', since: 5000 }])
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
    expect(jobWhereLine({ id: 'x', cardId: null, label: 'Job', where: 'demo-host', since: 0 }, 12 * 60_000)).toBe('on demo-host · 12m')
    expect(jobWhereLine({ id: 'x', cardId: null, label: 'Job', where: 'this computer', since: 0 }, 5000)).toBe('on this computer · 5s')
  })
  test('at most 20 lines, the rest counted', () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: `j${i}`, cardId: null, label: 'Job', where: 'demo-host', since: i }))
    const l = jobListOf('helperbot', many)
    expect(l.shown.length).toBe(20)
    expect(l.more).toBe(3)
    expect(l.boardHref).toContain('helperbot')
  })
})
