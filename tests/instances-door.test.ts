// Instances, copies of an agent you can talk to (src/instances/index.ts, app.ts, view.ts): the names callers use, and the service a
// command gets for this home. How a copy starts, ticks and ends is tested in instances, clones and remote-instances.

import { describe, expect, test } from 'bun:test'
import { cloneTitle, INSTANCE_ID_RE, instanceSession, type InstanceService } from '../src/instances/index.ts'
import { instancesAt } from '../src/instances/app.ts'
import { instanceAge, UNSEEN_AFTER_MS } from '../src/instances/view.ts'
import { mkdtempSync } from './tmp'

describe('a copy\'s id and names', () => {
  test('only i- and eight hex digits is a copy: an agent\'s name never is', () => {
    expect(INSTANCE_ID_RE.test('i-0123abcd')).toBe(true)
    for (const no of ['helperbot', 'i-0123abc', 'i-0123abcde', 'I-0123abcd', 'i-0123abcg', ' i-0123abcd']) expect(INSTANCE_ID_RE.test(no)).toBe(false)
  })

  test('its session is the agent and the id, so two agents\' copies never share one', () => {
    expect(instanceSession('helperbot', 'i-0123abcd')).toBe('helperbot--i-0123abcd')
  })

  test('its title is the one given, or a line from its task', () => {
    expect(cloneTitle({ title: '  Fix the   login  ', task: 'something else' })).toBe('Fix the login')
    expect(cloneTitle({ task: 'Write the release notes for friday' })).toBeTruthy()
    expect(cloneTitle({ title: 'x'.repeat(200), task: 't' }).length).toBeLessThanOrEqual(80)
  })
})

describe('instancesAt(home)', () => {
  test('a home with no copies lists none and finds none', async () => {
    const service: InstanceService = instancesAt(mkdtempSync('instances-door-'))
    expect(await service.list()).toEqual([])
    expect(await service.get('i-0123abcd')).toBeNull()
  })

  test('ending a copy that is not there says so, and changes nothing', async () => {
    const home = mkdtempSync('instances-door-')
    const r = await instancesAt(home).end('i-0123abcd')
    expect(r.ok).toBe(false)
    expect(await instancesAt(home).list()).toEqual([])
  })
})

describe('the pages\' words', () => {
  test('age: seconds, minutes, hours, days; a finished copy stops counting', () => {
    expect(instanceAge({ created: 0 }, 45_000)).toBe('45s')
    expect(instanceAge({ created: 0 }, 12 * 60_000)).toBe('12m')
    expect(instanceAge({ created: 0 }, 3 * 3_600_000)).toBe('3h')
    expect(instanceAge({ created: 0 }, 2 * 86_400_000)).toBe('2d')
    expect(instanceAge({ created: 0, ended: 60_000 }, 9 * 86_400_000)).toBe('1m')
    expect(UNSEEN_AFTER_MS).toBeGreaterThan(0)
  })
})
