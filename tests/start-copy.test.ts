import { describe, expect, test } from 'bun:test'
import { copyFormProblem, copyPlaces, copyRequest, EMPTY_COPY_FORM, COPY_TIER_CHOICES } from '../src/ui/start-copy.ts'

describe('Start a copy form', () => {
  test('a task is required', () => {
    expect(copyFormProblem(EMPTY_COPY_FORM)).not.toBeNull()
    expect(copyFormProblem({ ...EMPTY_COPY_FORM, task: '   ' })).not.toBeNull()
    expect(copyFormProblem({ ...EMPTY_COPY_FORM, task: 'tidy notes' })).toBeNull()
  })
  test('places: this computer, then connected workers only', () => {
    expect(copyPlaces([{ name: 'demo-linux', connected: true }, { name: 'demo-mac', connected: false }]).map(p => p.label)).toEqual(['This computer', 'demo-linux'])
  })
  test('the request: tier only for this computer, task trimmed', () => {
    expect(copyRequest('helperbot', { task: ' go ', where: '', tier: 'small' })).toEqual({ agent: 'helperbot', task: 'go', tier: 'small' })
    expect(copyRequest('helperbot', { task: 'go', where: 'demo-linux', tier: 'small' })).toEqual({ agent: 'helperbot', task: 'go', on: 'demo-linux' })
    expect(copyRequest('helperbot', { task: 'go', where: '', tier: '' })).toEqual({ agent: 'helperbot', task: 'go' })
    expect(copyRequest('helperbot', { task: 'go', where: '', tier: 'small', harness: 'agent-sdk' })).toEqual({ agent: 'helperbot', task: 'go', runner: 'agent-sdk' })
    expect(copyRequest('helperbot', { task: 'go', where: '', tier: 'small', harness: 'claude-code' })).toEqual({ agent: 'helperbot', task: 'go', tier: 'small', runner: 'claude-code' })
  })
  test('tier choices lead with the agent\'s own', () => { expect(COPY_TIER_CHOICES[0]!.value).toBe('') })
})
