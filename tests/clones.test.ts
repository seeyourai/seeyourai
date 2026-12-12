import { describe, expect, test } from 'bun:test'
import { cloneFormText, cloneFormTitle, cloneHref, cloneLine, cloneName, cloneSpeaker, clonesRunning, groupClones, shortId } from '../src/ui/clones.ts'

describe('clones in the sidebar', () => {
  test('groups clones under their agent, keeping order, and leaves agents without any out', () => {
    const g = groupClones([{ agent: 'a', id: '1' }, { agent: 'b', id: '2' }, { agent: 'a', id: '3' }])
    expect([...g.keys()]).toEqual(['a', 'b'])
    expect(g.get('a')!.map(c => c.id)).toEqual(['1', '3'])
    expect(g.get('c')).toBeUndefined()
    expect(groupClones([]).size).toBe(0)
  })
  test('names a clone as a clone, never as the agent', () => {
    expect(cloneName({ agent: 'tidybot', id: 'i-063dabcd' })).toBe('tidybot · clone i-063d')
    expect(shortId('odd')).toBe('odd')
    expect(cloneSpeaker({ agent: 'tidybot', id: 'i-063dabcd' })).toBe('clone i-063d of tidybot')
  })
  test('the line is the card, then the task', () => {
    expect(cloneLine({ task: ' fix  the\nlinks ', card: 'SYA-1' })).toBe('SYA-1 · fix the links')
    expect(cloneLine({ task: 'fix' })).toBe('fix')
  })
  test('addresses and words', () => {
    expect(cloneHref('helper bot', 'i-063dabcd')).toBe('/bot/helper%20bot/clone/i-063dabcd')
    expect(clonesRunning(0)).toBe('')
    expect(clonesRunning(1)).toBe('1 clone running')
    expect(clonesRunning(2)).toBe('2 clones running')
    expect(cloneFormTitle('tidybot')).toBe('Start a clone of tidybot')
    expect(cloneFormText('tidybot')).toContain('living brain')
  })
})
