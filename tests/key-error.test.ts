// What a run on an API key ended on, read on the worker from the lines the Agent SDK prints (src/workers/plan-limit.ts watchKey). To rule
// out: an error of the API that nobody hears of, a busy moment or the job's own work held against the key, and the model's words taken for
// either. The lines are as the SDK prints them; invented words.

import { describe, expect, test } from 'bun:test'
import { type KeyError, watchKey } from '../src/workers/plan-limit.ts'

const said = (text: string, more: object = {}) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] }, parent_tool_use_id: null, ...more })
const err = (error: string, text = `API Error: ${error}`) => said(text, { error })
const result = (more: object = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: true, ...more })
const seen = (...lines: string[]) => { const w = watchKey(); for (const l of lines) w.line(l); return [w.ended(), w.answered()] as [KeyError | null, boolean] }

describe('what a run on a key ended on', () => {
  test('every kind of error the SDK names, and one it does not name yet', () => {
    const kinds: Record<string, KeyError> = {
      billing_error: 'credit', authentication_failed: 'wrong', rate_limit: 'busy', overloaded: 'busy', server_error: 'busy', max_output_tokens: 'job',
      account_on_hold: 'error', verification_required: 'error', oauth_org_not_allowed: 'error', model_not_found: 'error', invalid_request: 'error', cloud_credential_error: 'error', unknown: 'error', made_up_later: 'error',
    }
    for (const [kind, is] of Object.entries(kinds)) expect([kind, ...seen(err(kind))]).toEqual([kind, is, false])
  })
  test('the words of the error itself: no credit under another name, a prompt that is too long, a connection that failed', () => {
    expect(seen(err('invalid_request', 'Your credit balance is too low to access the Anthropic API.'))[0]).toBe('credit')
    expect(seen(err('invalid_request', 'You have reached your specified API usage limits.'))[0]).toBe('credit')
    for (const own of ['Prompt is too long', 'prompt is too long: 210000 tokens > 200000 maximum', 'input length and `max_tokens` exceed context limit', 'image exceeds 5 MB maximum', 'Output blocked by content filtering policy']) expect([own, seen(err('invalid_request', own))[0]]).toEqual([own, 'job'])
    for (const net of ['API Error: Connection error.', 'API Error (Request timed out.)', 'getaddrinfo ENOTFOUND api.example.com', 'fetch failed']) expect([net, seen(err('unknown', net))[0]]).toEqual([net, 'busy'])
  })
  test('only the last word counts, and only the job’s own: a turn that worked clears it, a helper inside says nothing', () => {
    expect(seen(err('overloaded'), said('Now it works.'))).toEqual([null, true])
    expect(seen(said('I began.'), err('account_on_hold'))).toEqual(['error', true])
    expect(seen(err('account_on_hold'), said('fine', { parent_tool_use_id: 't1' }))).toEqual(['error', false])
    expect(seen(said('fine'), err('billing_error').replace('"parent_tool_use_id":null', '"parent_tool_use_id":"t1"'))).toEqual([null, true])
    expect(seen(said('The log says "error":"billing_error": your credit balance is too low.'))).toEqual([null, true])
  })
  test('an error only the last line tells, by its status', () => {
    for (const [status, is] of [[401, 'wrong'], [402, 'credit'], [403, 'error'], [404, 'error'], [429, 'busy'], [500, 'busy'], [529, 'busy']] as const) expect([status, ...seen(result({ api_error_status: status }))]).toEqual([status, is, false])
    // What the turn before it said is more exact.
    expect(seen(err('billing_error'), result({ api_error_status: 400 }))[0]).toBe('credit')
    // The job's own failure, and one that ended well.
    expect(seen(said('I could not.'), result({ subtype: 'error_during_execution', api_error_status: null }))).toEqual([null, true])
    expect(seen(said('Done.'), JSON.stringify({ type: 'result', subtype: 'success', is_error: false }))).toEqual([null, true])
  })
  test('lines that are no JSON, or of another shape, are passed over', () => {
    expect(seen('', '"error"', '{"type":"assistant","error":', '[]', 'null', '{"type":"assistant","message":7,"error":"unknown"}')).toEqual(['error', false])
  })
})
