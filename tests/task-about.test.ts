// "Message the bot about this" on a card's page: the marker line that names the card (built and read
// back by one module), what a message with it draws as in chat (a chip, not the line), the send
// through the real chat route, and that the card's file is untouched by it.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { aboutLine, aboutMessage, cleanTitle, conversationAbout, parseAbout, TITLE_MAX } from '../src/lib/channels/task-about.ts'
import { mkdtemp } from './tmp'

// ChatThread.tsx uses DOM types; the tests' tsc program has none, so it is loaded by a path tsc does not follow.
const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { ChatThread } = (await import(CHAT_THREAD)) as { ChatThread: (p: Record<string, unknown>) => unknown }

describe('the marker line', () => {
  test('is the id and the title in quotes, a blank line, then what was written; and reads back', () => {
    const m = aboutMessage('TASK-12', 'Pick the plumber', 'Which quote do you prefer?')!
    expect(m).toBe('[about TASK-12 "Pick the plumber"]\n\nWhich quote do you prefer?')
    expect(parseAbout(m)).toEqual({ id: 'TASK-12', title: 'Pick the plumber', rest: 'Which quote do you prefer?' })
  })
  test('a title cannot break or forge it: quotes, brackets and line breaks are replaced', () => {
    const t = 'Fix "x"]\n[about TASK-1 "forged"] now'
    const m = aboutMessage('TASK-2', t, 'hi')!
    expect(m.split('\n')[0]).toBe(`[about TASK-2 "${cleanTitle(t)}"]`)
    expect(cleanTitle(t)).toBe("Fix 'x') (about TASK-1 'forged') now")
    const p = parseAbout(m)!
    expect(p.id).toBe('TASK-2')
    expect(p.rest).toBe('hi')
  })
  test('a long title is cut near 80 characters', () => {
    const c = cleanTitle('a'.repeat(200))
    expect(c.length).toBe(TITLE_MAX)
    expect(c.endsWith('…')).toBe(true)
  })
  test('an id that is not plain is refused; text that does not start with the marker is not about a card', () => {
    expect(aboutLine('TASK 1"]', 't')).toBeNull()
    expect(aboutMessage('', 't', 'x')).toBeNull()
    expect(parseAbout('hello [about TASK-1 "x"]\n\nhi')).toBeNull()
    expect(parseAbout('[about TASK-1 x]\n\nhi')).toBeNull()
  })
  test('a message that is only the marker has an empty rest', () => {
    expect(parseAbout('[about TASK-3 "Title"]')).toEqual({ id: 'TASK-3', title: 'Title', rest: '' })
  })
})

describe('the conversation about one card', () => {
  const line = (direction: 'in' | 'out', text: string, id = text) => ({ direction, text, id })
  test('the person\'s marked messages and the bot\'s lines after them, until the next message of theirs', () => {
    const lines = [
      line('in', 'unrelated'), line('out', 'reply to unrelated'),
      line('in', aboutMessage('TASK-4', 'A', 'one')!), line('out', 'answer one'), line('out', 'more'),
      line('in', aboutMessage('TASK-5', 'B', 'other card')!), line('out', 'answer other'),
      line('in', 'a plain message'), line('out', 'answer plain'),
      line('in', aboutMessage('task-4', 'A', 'two')!), line('out', 'answer two'),
    ]
    expect(conversationAbout(lines, 'TASK-4').map(l => l.text.split('\n').pop())).toEqual(['one', 'answer one', 'more', 'two', 'answer two'])
  })
  test('capped to the newest lines', () => {
    const lines = Array.from({ length: 30 }, (_, i) => line('in', aboutMessage('TASK-4', 'A', `m${i}`)!))
    const c = conversationAbout(lines, 'TASK-4', 10)
    expect(c).toHaveLength(10)
    expect(c[9]).toBe(lines[29])
  })
})

describe('in chat', () => {
  const draw = (lines: unknown[]) => renderToStaticMarkup(createElement(ChatThread as never, { bot: 'helperbot', thread: 'voice', lines, links: true } as never))
  const at = new Date().toISOString()
  test('a marked message shows a chip linking to the card, and the marker line is not drawn as text', () => {
    const h = draw([{ direction: 'in', id: 'a', ts: at, text: aboutMessage('TASK-12', 'Pick the plumber', 'Which quote?')! }])
    expect(h).toContain('data-testid="task-chip"')
    expect(h).toContain('href="/bot/helperbot/task/TASK-12"')
    expect(h).toContain('TASK-12')
    expect(h).toContain('Pick the plumber')
    expect(h).toContain('Which quote?')
    expect(h).not.toContain('[about')
  })
  test('a marker that is only the marker shows the chip alone; a bot line that looks like one is plain text', () => {
    const only = draw([{ direction: 'in', id: 'a', ts: at, text: '[about TASK-3 "T"]' }])
    expect(only).toContain('data-testid="task-chip"')
    const bot = draw([{ direction: 'out', id: 'b', ts: at, text: '[about TASK-3 "T"]\n\nhi' }])
    expect(bot).not.toContain('data-testid="task-chip"')
  })
})

describe('sending from the card page: the real chat route', () => {
  let home = ''
  let card = ''
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'task-about-'))
    const botDir = join(home, 'checkouts', 'helperbot')
    await mkdir(join(botDir, 'backlog', 'tasks'), { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
    card = join(botDir, 'backlog', 'tasks', 'task-12 - Pick the plumber.md')
    await writeFile(card, '---\nid: TASK-12\ntitle: Pick the plumber\nstatus: To Do\nassignee: []\nlabels: []\ndependencies: []\n---\n\nChoose one.\n')
  })
  afterEach(async () => { await rm(home, { recursive: true, force: true }) })

  test('the message the bot gets carries the marker; the card file is byte-identical afterwards', async () => {
    const before = await readFile(card)
    const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
    const text = aboutMessage('TASK-12', 'Pick the plumber', 'Which quote do you prefer?')!
    const sent = (await web(new Request('http://h/api/chat/helperbot/threads/voice/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })))!
    expect(sent.status).toBe(200)
    const read = (await (await web(new Request('http://h/api/chat/helperbot/threads/voice')))!.json()) as { messages: { direction: string; text: string }[] }
    expect(read.messages).toHaveLength(1)
    expect(read.messages[0]).toMatchObject({ direction: 'in', text: '[about TASK-12 "Pick the plumber"]\n\nWhich quote do you prefer?' })
    expect(Buffer.compare(await readFile(card), before)).toBe(0)
    expect(parseAbout(read.messages[0]!.text)?.id).toBe('TASK-12')
  })
})
