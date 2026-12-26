// What the Usage page says of an API key, and what its form asks for (src/ui/api-key-words.ts). Invented names.

import { describe, expect, test } from 'bun:test'
import type { ApiKeysAnswer, ApiKeyView } from '../src/api-keys/view.ts'
import { KEY_FAILS } from '../src/api-keys/index.ts'
import { amountOf, formChange, formOf, keyState, planWords, usedWords } from '../src/ui/api-key-words.ts'

const NOW = Date.parse('2030-06-10T12:00:00Z')
const key = (o: Partial<ApiKeyView> = {}): ApiKeyView => ({ id: 'k-00000001', name: 'one', last4: '0001', on: true, amountUsd: 20, usedUsd: 4.2, renewsAt: Date.parse('2030-07-01T00:00:00Z'), useUp: false, runningUsd: 0, running: 0, computers: ['demo-linux'], ...o })
/** The computers as the page has them: jobs from agents may use a key on demo-linux only, and demo-old waits for its update. */
const at = (o: Partial<ApiKeysAnswer> = {}): ApiKeysAnswer => ({ keys: [], max: 20, computers: [{ name: 'this-computer', here: true, agents: false }, { name: 'demo-linux', agents: true }, { name: 'demo-mac', agents: false }, { name: 'demo-old', agents: true, old: true }], ...o })

describe('an API key in words', () => {
  test('its state: why it is not used, and what brings it back', () => {
    const said = (o: Partial<ApiKeyView>) => { const s = keyState(key(o), at(), NOW); return [s.text, s.tone, s.detail ?? ''] }
    expect(said({})).toEqual(['ready', 'ok', ''])
    expect(said({ on: false })[0]).toBe('off')
    expect(said({ amountUsd: 0 })[0]).toBe('left alone')
    expect(said({ computers: [] })[0]).toBe('no computer')
    expect(said({ ended: true })[0]).toBe('its date is past')
    expect(said({ refused: 'wrong' })[1]).toBe('warn')
    expect(said({ refused: 'credit' })[2]).toContain('from 1 Jul')
    expect(said({ usedUsd: 20 })).toEqual(['amount used', 'outline', 'Used again from 1 Jul.'])
  })
  test('"ready" is said only of a key that jobs can use now; else why not, and what to do', () => {
    const said = (o: Partial<ApiKeyView>, a = at()) => { const s = keyState(key(o), a, NOW); return `${s.text} (${s.tone}): ${s.detail ?? ''}` }
    expect(said({ computers: ['demo-mac', 'demo-linux'] })).toStartWith('ready (ok)')
    // Agents' jobs are switched off on all of its computers.
    expect(said({ computers: ['this-computer', 'demo-mac'] })).toBe('only for jobs you start (warn): Jobs that agents start cannot use it: “Jobs may use API keys” is off on this computer and demo-mac. The switch is on that computer’s page.')
    expect(said({ computers: ['demo-old', 'demo-mac'] })).toContain('off on demo-mac.')
    expect(said({ computers: ['demo-old'] })).toBe('needs an update (warn): The version on demo-old is too old to be sent a key. Update it, or choose another computer with Change.')
    expect(said({ computers: [] })).toStartWith('no computer (warn)')
    expect(said({ amountUsd: 0 })).toStartWith('left alone')
    expect(said({}, at({ problem: { what: 'count', text: 'x' } }))).toBe('not used now (warn): No key is used until the problem above is solved.')
    expect(said({ refused: 'failing' })).toBe('failed 3 jobs in a row (warn): Each ended on an error from Anthropic. Look at the key in the Claude Console, then say here that it is good.')
    expect(said({ restsUntil: NOW + 600_000 })).toBe('rests for a moment (outline): Anthropic had too much to do. Used again in about 10 minutes.')
    expect(KEY_FAILS).toBe(3)
    // What stops it for longer comes first.
    expect(said({ usedUsd: 20, restsUntil: NOW + 600_000 })).toStartWith('amount used')
  })
  test('a date that was changed: until when the use from before it counts', () => {
    const k = key({ expires: { on: '2030-01-14', monthly: true }, renewsAt: Date.parse('2030-07-01T00:00:00Z') })
    expect(planWords(k, NOW)).toBe('Used when the Claude accounts are out. Its credit runs out after 14 Jun, and every month. What was used before you changed the date counts until 30 Jun.')
  })
  test('what is used is always "about", with what running jobs have set aside', () => {
    expect(usedWords(key())).toBe('About $4.20 of $20 used this month')
    expect(usedWords(key({ running: 2, runningUsd: 10, usedUsd: 14.2 }))).toBe('About $14.20 of $20 used this month, with $10 set aside for 2 jobs running now')
    expect(usedWords(key({ once: true }))).toBe('About $4.20 of $20 used')
    expect(keyState(key({ once: true, usedUsd: 20 }), at(), NOW).detail).not.toContain('Jul')
    expect(planWords(key(), NOW)).toContain('again on 1 Jul')
    expect(planWords(key({ expires: { on: '2030-06-20' } }), NOW)).toContain('runs out after 20 Jun')
    expect(planWords(key({ useUp: true, expires: { on: '2030-01-14', monthly: true }, renewsAt: Date.parse('2030-06-15T00:00:00Z') }), NOW)).toBe('A share of it goes before the Claude accounts each day; when they are out, the rest too. Its credit runs out after 14 Jun, and every month.')
  })
  test('the form: an amount left empty is none; no key is asked for again; what is wrong is said', () => {
    expect(['', '20', '$7.5', '1,5', '1.000,00', '-1', 'x', '1e9'].map(amountOf)).toEqual([0, 20, 7.5, 1.5, null, null, null, null])
    const f = { ...formOf(null), name: ' two ', key: ' pasted ', amount: '5', computers: ['demo-linux'] }
    expect(formChange(f, null)).toEqual({ change: { do: 'add', name: 'two', key: 'pasted', workspaceId: '', amountUsd: 5, useUp: false, computers: ['demo-linux'] } })
    expect(formChange({ ...f, key: '' }, null)).toHaveProperty('missing')
    expect(formChange({ ...f, amount: 'much' }, null)).toHaveProperty('missing')
    const k = key({ expires: { on: '2030-06-20' } })
    expect(formOf(k).key).toBe('')
    expect(formChange({ ...formOf(k), date: '' }, k)).toEqual({ change: { do: 'change', id: k.id, name: 'one', workspaceId: '', amountUsd: 20, useUp: false, computers: ['demo-linux'], expires: null } })
  })
})
