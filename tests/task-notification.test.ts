// Which transcript entries are real stop notifications. Shared by everything that counts
// running sub-agents, so the rule lives in one place.
import { describe, expect, test } from 'bun:test'
import { stoppedTaskIds } from '../src/lib/claude/task-notification.ts'

const note = (id: string) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>`

describe('stoppedTaskIds', () => {
  test('a user string, a user text block and a queue-operation are stops', () => {
    expect(stoppedTaskIds({ type: 'user', message: { content: note('a1') } })).toEqual(['a1'])
    expect(stoppedTaskIds({ type: 'user', message: { content: [{ type: 'text', text: note('a2') }] } })).toEqual(['a2'])
    expect(stoppedTaskIds({ type: 'queue-operation', content: note('a3') })).toEqual(['a3'])
  })

  test('an unterminated notification still counts (Claude Code does not always close it)', () => {
    expect(stoppedTaskIds({ type: 'queue-operation', content: '<task-notification>\n<task-id>a4</task-id>\n<status>killed</status>' })).toEqual(['a4'])
  })

  test('a tool result quoting a notification is not a stop, as a string or nested text', () => {
    expect(stoppedTaskIds({ type: 'user', message: { content: [{ type: 'tool_result', content: note('b1') }] } })).toEqual([])
    expect(stoppedTaskIds({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: note('b2') }] }] } })).toEqual([])
  })

  test('a bare task id outside a notification, or in an assistant turn, is not a stop', () => {
    expect(stoppedTaskIds({ type: 'user', message: { content: 'see <task-id>c1</task-id>' } })).toEqual([])
    expect(stoppedTaskIds({ type: 'assistant', message: { content: [{ type: 'text', text: note('c2') }] } })).toEqual([])
    expect(stoppedTaskIds({ type: 'queue-operation', content: { text: note('c3') } })).toEqual([])
  })

  test('one entry can stop several tasks', () => {
    expect(stoppedTaskIds({ type: 'user', message: { content: note('d1') + '\n' + note('d2') } })).toEqual(['d1', 'd2'])
  })
})
