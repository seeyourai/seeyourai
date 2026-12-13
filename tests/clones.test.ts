import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isCloneDiagnostic } from '../src/lib/jobs/clone-chat.ts'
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

const ui = (file: string) => import(`../src/ui/${file}`)

describe('saved clone chats', () => {
  test('the agent offers archived clones and each row shows its task, end time, reason and chat link', async () => {
    const { BotInstances, ArchivedCloneList } = await ui('components/BotInstances.tsx') as {
      BotInstances: (props: { bot: string }) => ReactElement
      ArchivedCloneList: (props: { clones: Record<string, unknown>[] }) => ReactElement
    }
    expect(renderToStaticMarkup(createElement(BotInstances, { bot: 'helperbot' }))).toContain('Archived clones')
    const ended = '2026-12-11T12:00:00.000Z'
    const html = renderToStaticMarkup(createElement(ArchivedCloneList, { clones: [{
      agent: 'helperbot', id: 'i-00000001', task: 'Sort\n notes', ended: Date.parse(ended), endReason: 'done (blocked)',
    }] }))
    expect(html).toContain('href="/bot/helperbot/clone/i-00000001"')
    expect(html).toContain('Sort notes')
    expect(html).toContain(`dateTime="${ended}"`)
    expect(html).toContain('done (blocked)')
  })

  test('a finished clone is quiet while the original agent is working', async () => {
    const { pollStore } = await ui('shared-poll.ts')
    const { ChatThread } = await ui('components/ChatThread.tsx')
    const previous = pollStore.get('bots').data
    pollStore.prime('bots', { bots: [{ bot: 'helperbot', running: true, working: true }] })
    try {
      const render = (readOnly: boolean) => renderToStaticMarkup(createElement(ChatThread, {
        bot: 'helperbot', thread: 'i-00000001', botLabel: 'clone of helperbot', readOnly, lines: [],
      }))
      expect(render(false)).toContain('clone of helperbot is working')
      expect(render(true)).not.toContain('data-testid="chat-working"')
    } finally {
      pollStore.prime('bots', previous)
    }
  })

  test('only bare diagnostic rows match the legacy transcript filter', () => {
    expect(isCloneDiagnostic('Claude Code 2.1.346')).toBe(true)
    expect(isCloneDiagnostic('· Bash')).toBe(true)
    expect(isCloneDiagnostic('· mcp__job__done')).toBe(true)
    expect(isCloneDiagnostic('Claude Code 2.1.346 is installed.')).toBe(false)
    expect(isCloneDiagnostic('· Bash completed the check')).toBe(false)
    expect(isCloneDiagnostic('· Bash\nThe check passed.')).toBe(false)
  })
})
