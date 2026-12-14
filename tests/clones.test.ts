import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isCloneDiagnostic } from '../src/lib/jobs/clone-chat.ts'
import { cloneTitle, deriveTitle, cloneStartedLine } from '../src/lib/jobs/instance-title.ts'
import { instanceHeader } from '../src/lib/jobs/instance.ts'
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
  test('the line uses the title, not the long brief', () => {
    expect(cloneLine({ task: 'Sort the tomato notes. Sources: a, b, c.', card: 'SYA-1' })).toBe('SYA-1 · Sort the tomato notes')
    expect(cloneLine({ task: 'long brief', title: 'Tomato plan' })).toBe('Tomato plan')
  })
  test('title derivation: sentence, word boundary, very long, empty', () => {
    expect(deriveTitle('  Sort the\n tomato notes.  Then rest. ')).toBe('Sort the tomato notes')
    expect(deriveTitle('Check the seed order')).toBe('Check the seed order')
    const long = deriveTitle('Compare every variety of tomato in the notes folder against the seed order and the garden calendar for the spring beds')
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBeLessThanOrEqual(61)
    expect(long).toBe('Compare every variety of tomato in the notes folder against…')
    expect(deriveTitle('x'.repeat(300))).toBe(`${'x'.repeat(60)}…`)
    expect(deriveTitle('   \n ')).toBe('')
    expect(cloneTitle({ task: 'abc. def', title: '  Mine ' })).toBe('Mine')
    expect(cloneTitle({ task: 'abc. def', title: '' })).toBe('abc')
    expect(cloneStartedLine('Mine')).toBe('Clone started: Mine')
  })
  test('the clone is told to greet in a line or two in its own words', () => {
    const h = instanceHeader({ id: 'i-1', agent: 'helperbot', task: 'Sort the tomato notes. Sources: x.', base: 'abc', address: 'helperbot+i-1' })
    expect(h).toContain('one or two short lines')
    expect(h).toContain('"Sort the tomato notes"')
    expect(h).toContain('do not restate your task or brief word for word')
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
  test('the chat shows clone links only when there are running or archived clones', async () => {
    const { CloneLinks } = await ui('components/BotInstances.tsx') as {
      CloneLinks: (props: { bot: string; running: object[]; archivedCount: number }) => ReactElement | null
    }
    const { Dialog } = await ui('components/ui/dialog.tsx')
    const html = (running: object[], archivedCount: number) => renderToStaticMarkup(createElement(Dialog, {}, createElement(CloneLinks, { bot: 'helperbot', running, archivedCount })))
    expect(html([], 0)).toBe('')
    expect(html([], 1)).toContain('Archived clones')
    expect(html([{ agent: 'helperbot', id: 'i-00000001', state: 'running' }], 0)).toContain('1 clone running')
    expect(html([{ agent: 'helperbot', id: 'i-00000001', state: 'running' }], 0)).toContain('Archived clones')
  })

  test('each archived clone shows its task, end time, reason and chat link', async () => {
    const { ArchivedCloneList } = await ui('components/BotInstances.tsx') as {
      ArchivedCloneList: (props: { clones: Record<string, unknown>[] }) => ReactElement
    }
    expect(renderToStaticMarkup(createElement(ArchivedCloneList, { clones: [] }))).toContain('No archived clones yet.')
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

describe('clone thread side rows', () => {
  test('labels name both parties and never say the job', async () => {
    const { sideLabel, sidePreview, waitingOnOriginal } = await import('../src/lib/jobs/clone-chat.ts')
    expect(sideLabel('to-original', 'helperbot', true)).toBe('Asked helperbot ↗')
    expect(sideLabel('to-original', 'helperbot')).toBe('Wrote to helperbot ↗')
    expect(sideLabel('from-original', 'helperbot')).toBe('helperbot answered ↘')
    expect(sidePreview('a\n  b')).toBe('a b')
    expect(sidePreview('x'.repeat(200)).length).toBe(90)
    expect(waitingOnOriginal([{}, { side: 'to-original', ask: true }], 'helperbot')).toBe("Waiting on helperbot's answer")
    expect(waitingOnOriginal([{ side: 'to-original', ask: true }, { side: 'from-original' }, {}], 'helperbot')).toBeNull()
    expect(waitingOnOriginal([{ side: 'to-original' }], 'helperbot')).toBeNull()
    expect(waitingOnOriginal([], 'helperbot')).toBeNull()
    expect(sideLabel('note', 'helperbot')).toBe('Note')
    // A progress note after a question does not clear the wait.
    expect(waitingOnOriginal([{ side: 'to-original', ask: true }, { side: 'note' }], 'helperbot')).toBe("Waiting on helperbot's answer")
  })
  test('the row shows the preview, marks its side, and old messages are untouched', async () => {
    const { CloneSideRow } = await ui('components/CloneSideRow.tsx') as { CloneSideRow: (p: object) => ReactElement }
    const h = renderToStaticMarkup(createElement(CloneSideRow as never, { original: 'helperbot', side: 'to-original', ask: true, text: 'Which beds?' }))
    expect(h).toContain('Asked helperbot ↗')
    expect(h).toContain('data-side="to-original"')
    expect(h).toContain('Which beds?')
    expect(h).toContain('data-voice="clone"')
  })
  test('the original\'s relay and the clone\'s note are quiet rows with their own tint, not bubbles', async () => {
    const { CloneSideRow } = await ui('components/CloneSideRow.tsx') as { CloneSideRow: (p: object) => ReactElement }
    const from = renderToStaticMarkup(createElement(CloneSideRow as never, { original: 'helperbot', side: 'from-original', text: 'FYI: the seed order is in.' }))
    expect(from).toContain('data-voice="original"')
    expect(from).toContain('helperbot answered')
    expect(from).not.toContain('chat-bubble')
    const note = renderToStaticMarkup(createElement(CloneSideRow as never, { original: 'helperbot', side: 'note', clone: 'clone i-3f9a of helperbot', text: 'r2 checked the beds, gate ok' }))
    expect(note).toContain('data-voice="clone"')
    expect(note).toContain('clone i-3f9a of helperbot · update')
    expect(note).toContain('data-testid="clone-side-text"') // a note shows whole: it is the clone's update to the owner
  })
})

import { sideFromJobNote } from '../src/lib/jobs/clone-chat.ts'
test('a remote clone\'s question and mail to its original become side rows; other notes stay notes', () => {
  expect(sideFromJobNote('Question q3, the job is blocked until it is answered: Which bed gets the tomatoes?', 'helperbot')).toEqual({ side: 'to-original', text: 'Which bed gets the tomatoes?', ask: true })
  expect(sideFromJobNote('Clone i-1 mailed helperbot: Plan ready', 'helperbot')).toEqual({ side: 'to-original', text: 'Plan ready', ask: false })
  expect(sideFromJobNote('Clone i-1 mailed otherbot: hello', 'helperbot')).toBeNull()
  expect(sideFromJobNote('Sorted the notes into three beds.', 'helperbot')).toBeNull()
})

describe('a clone with a task speaks first', () => {
  const task = { id: 'i-1', agent: 'helperbot', task: 'Sort the tomato notes', base: 'abc', address: 'helperbot+i-1' }
  test('the brief tells it to post a note first, keep updating, close, and answer the owner at the next break', () => {
    const h = instanceHeader(task)
    expect(h).toContain('SPEAK FIRST')
    expect(h).toContain('what you understood')
    expect(h).toContain('posts straight to their chat thread')
    expect(h).toContain('KEEP THEM UPDATED')
    expect(h).toContain('closing line')
    expect(h).toContain('answer them at your next break')
    expect(h).not.toContain('Progress and notes are for the card')
  })
  test('a clone on a worker computer and a non-Claude clone get the same instructions', () => {
    for (const h of [instanceHeader(task, undefined, 'demo-host'), instanceHeader(task, { selfRun: ['seeyourai'], bridgeDir: '/demo/bridge' })]) {
      expect(h).toContain('SPEAK FIRST')
      expect(h).toContain('KEEP THEM UPDATED')
      expect(h).toContain('answer them at your next break')
    }
  })
  test('a clone with no task keeps the short hello and does not get the task-speaking rules', () => {
    const h = instanceHeader({ ...task, task: '' })
    expect(h).not.toContain('SPEAK FIRST')
    expect(h).toContain('ask where they want to start')
  })
})
