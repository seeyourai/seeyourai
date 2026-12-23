import { describe, expect, test } from 'bun:test'
import { jobsByAgent, jobsSummaryText, titleOf, jobListOf, jobsRunningText, jobWhereLine, runningJobsByAgent } from '../src/ui/agent-jobs.ts'
import type { RunRecordJob } from '../src/workers/run-record.ts'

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
    expect(l.allHref).toBe('/bot/helperbot/activity?view=jobs')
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
  // A job from a card is sent "Task HELP-3: …": the line names the card already.
  expect(titleOf('Task HELP-3: Water the beds\n\nDescription:\nx', 'HELP-3')).toBe('Water the beds')
  expect(titleOf('Task HELP-3: Water the beds')).toBe('Task HELP-3: Water the beds')
  expect(titleOf('Task HELP-3:', 'HELP-3')).toBe('Task HELP-3:')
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

describe('queued jobs', () => {
  const q = (o: Partial<RunRecordJob>) => job({ status: 'queued', worker: 'demo-mac', ...o })
  const jobs = [
    job({ id: 'r1', agent: 'gardenbot', worker: 'demo-mac', startedAt: 10 }),
    job({ id: 'r2', agent: 'gardenbot', worker: 'demo-mac', startedAt: 11 }),
    job({ id: 'r3', agent: 'helperbot', worker: 'demo-linux', startedAt: 12 }),
    job({ id: 'x', agent: 'gardenbot', worker: 'demo-mac', status: 'done' }),
    q({ id: 'q2', createdAt: 200 }),
    q({ id: 'q1', createdAt: 100, card: { bot: 'helperbot', id: 'HELP-4' } }),
  ]
  test('queued jobs follow the running ones, in the order asked, each counting what is ahead on its computer', () => {
    const l = jobsByAgent(jobs).get('helperbot')!
    expect(l.map(j => j.id)).toEqual(['r3', 'q1', 'q2'])
    expect(l[0]!.queued).toBeUndefined()
    expect(l[1]).toMatchObject({ queued: true, behind: 2, where: 'demo-mac', label: 'HELP-4', since: 100 })
    expect(l[2]).toMatchObject({ queued: true, behind: 3 })
  })
  test('an agent with only queued jobs is listed; a finished job and a clone are not', () => {
    const m = jobsByAgent([q({ id: 'a', agent: 'solo' }), q({ id: 'b', agent: 'solo', status: 'done' }), q({ id: 'c', agent: 'solo', instance: 'i-1' } as never)])
    expect(m.get('solo')!.map(j => j.id)).toEqual(['a'])
    expect(jobsByAgent(null).size).toBe(0)
  })
  test('a long queue shows its first three lines and counts the rest', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `q${i}`, cardId: null, label: 'Job', title: null, where: 'demo-mac', worker: 'demo-mac', since: i, queued: true as const, behind: i }))
    const run = { id: 'r', cardId: null, label: 'Job', title: null, where: 'demo-host', worker: 'demo-host', since: 0 }
    const l = jobListOf('helperbot', [run, ...many])
    expect(l.shown.map(j => j.id)).toEqual(['r', 'q0', 'q1', 'q2'])
    expect(l.more).toBe(6)
  })
  test('the summary and the queued line say what they wait behind', () => {
    const l = jobsByAgent(jobs).get('helperbot')!
    expect(jobsSummaryText(l)).toBe('1 running · 2 queued')
    expect(jobsSummaryText(l.filter(j => j.queued))).toBe('2 queued')
    expect(jobsSummaryText(l.filter(j => !j.queued))).toBe('1 job running')
    expect(jobWhereLine(l[1]!, 0)).toBe('queued on demo-mac, behind 2 jobs')
    expect(jobWhereLine({ ...l[1]!, behind: 1 }, 0)).toBe('queued on demo-mac, behind 1 job')
    expect(jobWhereLine({ ...l[1]!, behind: 0 }, 0)).toBe('queued on demo-mac, next up')
  })
})
