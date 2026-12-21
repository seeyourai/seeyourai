// A clone's full terminal target (cloneTerminalTarget): found from the server's own record, never from a name in the request.
import type { InstanceService } from '../src/instances/instance-types.ts'
import { describe, expect, test } from 'bun:test'
import { cloneTerminalTarget } from '../src/commands/terminal-routes.ts'

type Rec = Record<string, unknown>
const rec = (id: string, more: Rec = {}) => ({ id, agent: 'helperbot', session: `helperbot--${id}`, state: 'running', ...more })
const store: Record<string, Rec> = {
  'i-0123abcd': rec('i-0123abcd'),
  'i-0000eeee': rec('i-0000eeee', { state: 'ended' }),
  'i-0000ffff': rec('i-0000ffff', { remote: { worker: 'demo-linux', job: 'j-1', after: 0 } }),
  'i-0000bbbb': rec('i-0000bbbb', { session: 'helperbot' }), // a record naming the agent's own session
}
const svc = { get: async (id: string) => (store[id] ?? null) as never } as Pick<InstanceService, 'get'>
const yes = async () => true
const no = async () => false

describe('cloneTerminalTarget', () => {
  const rows: Array<[string, string, ((s: string) => Promise<boolean>), unknown]> = [
    ['running, session there', 'i-0123abcd', yes, { session: 'helperbot--i-0123abcd', adhoc: false, running: true }],
    ['running, session gone', 'i-0123abcd', no, { session: 'helperbot--i-0123abcd', adhoc: false, running: false }],
    ['ended', 'i-0000eeee', yes, { session: 'helperbot--i-0000eeee', adhoc: false, running: false }],
    ['on a worker', 'i-0000ffff', yes, null],
    ['unknown id', 'i-9999aaaa', yes, null],
    ['record names another session', 'i-0000bbbb', yes, null],
    ['a session name instead of an id', 'helperbot', yes, null],
  ]
  for (const [name, id, has, want] of rows) test(name, async () => expect(await cloneTerminalTarget(id, svc, has)).toEqual(want as never))
  test('no instance service: refused', async () => expect(await cloneTerminalTarget('i-0123abcd', undefined, yes)).toBeNull())
  test('the session asked about is the record\'s, whatever the request holds', async () => {
    const asked: string[] = []
    await cloneTerminalTarget('i-0123abcd', svc, async s => { asked.push(s); return true })
    expect(asked).toEqual(['helperbot--i-0123abcd'])
  })
})
