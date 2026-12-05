// The web channel's side of a phone call: mode="call" on the bot's envelope, and reply { end_call }.

import { describe, expect, test } from 'bun:test'
import { CALL_INSTRUCTIONS, callMeta, endCallField } from '../channels/web/call.ts'

describe('web channel: calls', () => {
  test('a line said on a call is marked mode="call"; any other line is not', () => {
    expect(callMeta({ mode: 'call' })).toEqual({ mode: 'call' })
    expect(callMeta({ mode: 'other' })).toEqual({})
    expect(callMeta({})).toEqual({})
    expect(callMeta(null)).toEqual({})
  })

  test('end_call: true hangs up, false or absent does not, anything else is refused', () => {
    expect(endCallField(true)).toEqual({ end_call: true })
    expect(endCallField(false)).toEqual({})
    expect(endCallField(undefined)).toEqual({})
    expect(endCallField('yes')).toHaveProperty('error')
  })

  test('the bot is told how to pick up and hang up', () => {
    expect(CALL_INSTRUCTIONS).toContain('mode="call"')
    expect(CALL_INSTRUCTIONS).toContain('end_call: true')
  })
})
