import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isCloneDiagnostic, presentCloneThread, type CloneChatLine, type ClonePlacement } from '../src/instances/clone-chat.ts'
import { cloneTitle, deriveTitle, cloneStartedLine } from '../src/workers/instance-title.ts'
import { instanceHeader } from '../src/workers/instance.ts'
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
    expect(cloneName({ agent: 'helperbot', id: 'i-063dabcd' })).toBe('helperbot · clone i-063d')
    expect(shortId('odd')).toBe('odd')
    expect(cloneSpeaker({ agent: 'helperbot', id: 'i-063dabcd' })).toBe('clone i-063d of helperbot')
  })
  test('the line is the card, then the task', () => {
    expect(cloneLine({ task: ' fix  the\nlinks ', card: 'HELP-1' })).toBe('HELP-1 · fix the links')
    expect(cloneLine({ task: 'fix' })).toBe('fix')
  })
  test('the line uses the title, not the long brief', () => {
    expect(cloneLine({ task: 'Sort the tomato notes. Sources: a, b, c.', card: 'HELP-1' })).toBe('HELP-1 · Sort the tomato notes')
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
    // A title that already says it started is not prefixed again, however many times it was wrapped.
    expect(cloneStartedLine('Clone started: Mine')).toBe('Clone started: Mine')
    expect(cloneStartedLine('Clone started: Clone started: Mine')).toBe('Clone started: Mine')
    expect(cloneStartedLine(cloneStartedLine('Mine'))).toBe('Clone started: Mine')
    expect(cloneStartedLine('Mine', 'demo-host')).toBe('Clone started on demo-host: Mine')
    expect(cloneStartedLine(cloneStartedLine('Mine', 'demo-host'))).toBe('Clone started on demo-host: Mine')
    expect(cloneStartedLine('Clone started: Clone started on demo-host: Mine')).toBe('Clone started on demo-host: Mine')
    expect(cloneStartedLine('Clone started on demo-host: Clone started: Mine')).toBe('Clone started on demo-host: Mine')
    expect(cloneTitle({ task: 'the brief', title: 'Clone started: Mine' })).toBe('Mine')
    expect(cloneTitle({ task: 'the brief', title: 'Clone started: Clone started: Mine' })).toBe('Mine')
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
    expect(cloneFormTitle('helperbot')).toBe('Start a clone of helperbot')
    expect(cloneFormText('helperbot')).toContain('living brain')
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

  test('on a computer the clones are one button: how many, a plan limit at once, and still there for archived ones alone', async () => {
    const { CloneMenu } = await ui('components/BotInstances.tsx') as { CloneMenu: (props: Record<string, unknown>) => ReactElement | null }
    const html = (running: object[], archivedCount: number) => renderToStaticMarkup(createElement(CloneMenu, { bot: 'helperbot', running, archivedCount, now: 0, onArchived: () => {} }))
    const clone = { agent: 'helperbot', id: 'i-00000001', state: 'running', task: 'Sort notes' }
    expect(html([], 0)).toBe('')
    expect(html([], 1)).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*>Clones</)
    expect(html([clone], 0)).toMatch(/>1 clone</)
    expect(html([clone, { ...clone, id: 'i-00000002', planLimit: {} }], 0)).toMatch(/>2 clones<.*1 blocked by a plan limit/)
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
    const { sideLabel, sidePreview, waitingOnOriginal } = await import('../src/instances/clone-chat.ts')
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
  test('the original\'s relay and the clone\'s note are quiet neutral rows, not bubbles', async () => {
    const { CloneSideRow } = await ui('components/CloneSideRow.tsx') as { CloneSideRow: (p: object) => ReactElement }
    const from = renderToStaticMarkup(createElement(CloneSideRow as never, { original: 'helperbot', side: 'from-original', text: 'FYI: the seed order is in.' }))
    expect(from).toContain('data-voice="original"')
    expect(from).toContain('helperbot answered')
    expect(from).not.toContain('chat-bubble')
    const note = renderToStaticMarkup(createElement(CloneSideRow as never, { original: 'helperbot', side: 'note', clone: 'clone i-3f9a of helperbot', text: 'r2 checked the beds, gate ok' }))
    expect(note).toContain('data-voice="clone"')
    expect(note).toContain('clone i-3f9a of helperbot · update ↗')
    expect(note).toContain('data-testid="clone-side-text"') // a note shows whole: it is the clone's update to the owner
  })
})

import { sideFromJobNote } from '../src/instances/clone-chat.ts'

const see = (p: ClonePlacement) => p.kind === 'bubble' ? `${p.author} ${p.place}: ${p.text}` : p.kind === 'side' ? `side ${p.side}: ${p.text}` : `system: ${p.text}`

describe('clone chat sides', () => {
  const lines: CloneChatLine[] = [
    { direction: 'out', text: 'Clone started: Clone started: Say hello and you are done' },
    { direction: 'out', text: 'hello' },
    { direction: 'out', side: 'note', text: 'checking the beds' },
    { direction: 'out', side: 'to-original', text: 'Which bed?' },
    { direction: 'in', text: 'Thanks' },
    { direction: 'out', text: 'Done: said hello' },
  ]
  test('in the clone view the announcement is one system line, the owner is right, and every reply, update and done is the clone', () => {
    expect(presentCloneThread(lines, 'clone').map(see)).toEqual([
      'system: Clone started: Say hello and you are done',
      'clone left: hello',
      'clone left: checking the beds',
      'side to-original: Which bed?',
      'owner right: Thanks',
      'clone left: Done: said hello',
    ])
  })
  test('in the parent view an update stays a side row and the announcement is not doubled', () => {
    const parent = presentCloneThread(lines, 'parent').map(see)
    expect(parent).toContain('side note: checking the beds')
    expect(parent).toContain('system: Clone started: Say hello and you are done')
    expect(parent.join('\n')).not.toContain('Clone started: Clone started')
  })
  test('the clone view draws the announcement as a centred note and the update as a clone bubble; the parent view keeps the dashed update', async () => {
    const { ChatThread } = await ui('components/ChatThread.tsx') as {
      ChatThread: (props: {
        bot: string; thread: string; youLabel: string; botLabel: string
        lines: { id: string; direction: 'in' | 'out'; ts: string; text: string; side?: 'note' }[]
        clone?: { original: string; originalLabel: string }
      }) => ReactElement
    }
    const lines = [
      { id: 'c0', direction: 'out' as const, ts: '2026-12-02T14:41:00Z', text: 'Clone started: Clone started: Say hello and you are done' },
      { id: 'c1', direction: 'out' as const, ts: '2026-12-02T14:42:00Z', text: 'hello' },
      { id: 'c2', direction: 'out' as const, ts: '2026-12-02T14:43:00Z', side: 'note' as const, text: 'checking the beds' },
      { id: 'c3', direction: 'out' as const, ts: '2026-12-02T14:44:00Z', text: 'Done: said hello' },
    ]
    const base = { bot: 'helperbot', thread: 'i-3f9a1c20', youLabel: 'you', botLabel: 'clone i-3f9a of helperbot', lines }
    const chat = (clone?: { original: string; originalLabel: string }) => renderToStaticMarkup(createElement(ChatThread, clone ? { ...base, clone } : base))
    const clone = chat({ original: 'helperbot', originalLabel: 'helperbot' })
    expect(clone).toContain('data-testid="clone-started-note"')
    expect(clone).toContain('Clone started: Say hello and you are done')
    expect(clone).not.toContain('Clone started: Clone started')
    expect(clone).not.toContain('class="chat-row in')
    expect(clone).not.toContain('data-side="note"')
    expect(clone).toContain('data-testid="clone-pill"')
    expect(clone).toContain('checking the beds')
    expect(clone).toContain('Done: said hello')
    const parent = chat()
    expect(parent).toContain('data-side="note"')
    expect(parent).toContain('data-testid="clone-side-row"')
    expect(parent).not.toContain('data-testid="clone-pill"')
  })
})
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
  test('every variant asks the owner before done, and no longer ends itself', () => {
    const none = { ...task, task: '' }
    for (const t of [task, none]) {
      for (const h of [instanceHeader(t), instanceHeader(t, undefined, 'demo-host'), instanceHeader(t, { selfRun: ['seeyourai'], bridgeDir: '/demo/bridge' })]) {
        expect(h).toContain("That's done. Anything else, or shall I archive this clone?")
        expect(h).toContain('call done only after they say yes in your thread')
        expect(h).toContain('The done call ends your clone')
        expect(h).not.toContain('without asking the owner to confirm or approve')
        expect(h).not.toContain('and then the done call')
        expect(h).toContain('FIRST commit your work (no branch left with uncommitted changes)')
        expect(h).toContain('tap card')
      }
    }
  })
  test('the ask to archive waits for the result, is not for conversation, and is not repeated', () => {
    for (const t of [task, { ...task, task: '' }]) {
      const h = instanceHeader(t)
      // One place says when to ask, so no other line can trigger it early.
      expect(h.split('shall I archive this clone?')).toHaveLength(2)
      expect(h).toContain('nothing still runs and the owner has had the result')
      expect(h).toContain('not in mere conversation or on a follow-up question')
      // A note posts at once, the plain reply only at the end of the turn: the result has to go first, as a note.
      expect(h).toContain('first a note with the closing line and result')
      expect(h.indexOf('first a note with the closing line and result')).toBeLessThan(h.indexOf('shall I archive this clone?'))
      expect(h).toContain('Ask once per finished piece of work')
    }
  })
  test('a clone with no task keeps the short hello and does not get the task-speaking rules', () => {
    const h = instanceHeader({ ...task, task: '' })
    expect(h).not.toContain('SPEAK FIRST')
    expect(h).toContain('ask where they want to start')
  })
})

describe('tiny picture letters', () => {
  test('one letter under 24px, two from sm up', async () => {
    const { lettersFor } = (await import(`../src/ui/${'components/BotPicture.tsx'}`)) as { lettersFor: (t: string, s: string) => string }
    expect(lettersFor('HE', 'xs')).toBe('H')
    expect(lettersFor('HE', 'sm')).toBe('HE')
  })
})
