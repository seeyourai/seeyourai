// Decision cards in the conversation: the pure rules (lib/channels/chat-decision.ts), the bot's `ask`
// tool (channels/web/ask.ts, and the web channel server run for real), the daemon's answer route
// (commands/chat.ts answerCard), the remote proxy, and the card as the page draws it.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ANSWER_HINT, answerText, answerWords, cardState, checkDecision, decisionText, openCard, parseDecision, tappedChoice, type CardLine, type Decision,
} from '../src/lib/channels/chat-decision.ts'
import { appendMessage, appendThreadLine, readThread, threadPath } from '../src/commands/chat.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { findPeer, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { ASK_TOOL, runAsk } from '../channels/web/ask.ts'
import { CANVAS_TOOL } from '../channels/web/canvas.ts'
import { startChannelServer } from './channel-server.ts'
import { spokenText } from '../src/lib/talk/talk-journal.ts'
import { mkdtemp } from './tmp'

// The components use browser types; loaded by a path tsc does not follow (as tests/permission-card.test.ts does).
const ui = (f: string) => import(`../src/ui/${f}`)
type C = FunctionComponent<any>
const { DecisionCard } = (await ui('components/DecisionCard.tsx')) as { DecisionCard: C }
const { ChatThread } = (await ui('components/ChatThread.tsx')) as { ChatThread: C }

let home = ''
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'chat-decision-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const NEWSLETTER = { question: 'Post this to the garden club newsletter now?', choices: ['Yes, post it', 'Make changes first'], recommended: 'A' }
const card = (): Decision => (checkDecision(NEWSLETTER) as { decision: Decision }).decision

// ---------------------------------------------------------------- the rules

describe('checkDecision (the ask tool\'s arguments)', () => {
  test('a question, choices and a recommended letter', () => {
    expect(checkDecision({ ...NEWSLETTER, context: '  It goes to\n140 members. ' })).toEqual({
      ok: true, decision: { question: NEWSLETTER.question, context: 'It goes to 140 members.', choices: ['Yes, post it', 'Make changes first'], recommended: 0 },
    })
  })
  test('refused, each with a reason a bot can act on', () => {
    const no = (o: object) => { const r = checkDecision(o as never); expect(r.ok).toBe(false); return (r as { error: string }).error }
    expect(no({ choices: ['a'] })).toContain('question is required')
    expect(no({ question: 'Q?', choices: [] })).toContain('1-3')
    expect(no({ question: 'Q?', choices: ['a', 'b', 'c', 'd'] })).toContain('the most is 3')
    expect(no({ question: 'Q?', choices: ['Yes', 'Something else'] })).toContain('added to every card')
    expect(no({ question: 'Q?', choices: ['Yes', 'yes'] })).toContain('same as an earlier')
    expect(no({ question: 'Q?', choices: ['x'.repeat(61)] })).toContain('the most is 60')
    expect(no({ question: 'Q?', choices: ['a', 'b'], recommended: 'C' })).toContain('recommended')
    expect(no({ question: 'x'.repeat(201), choices: ['a'] })).toContain('the most is 200')
    expect(no({ question: 'Q?', choices: ['a'], context: 7 })).toContain('context')
  })
  test('parseDecision reads back what was stored, and nothing malformed', () => {
    expect(parseDecision(card())).toEqual(card())
    expect(parseDecision({ question: 'Q?', choices: ['a', 'b', 'c', 'd'] })).toBeNull()
    expect(parseDecision({ question: 'Q?', choices: ['a'], recommended: 5 })).toBeNull()
    expect(parseDecision('Q?')).toBeNull()
    expect(parseDecision(null)).toBeNull()
  })
  test('the plain text of a card, and of a tap on it', () => {
    expect(decisionText(card())).toBe('Post this to the garden club newsletter now?\nA. Yes, post it\nB. Make changes first')
    expect(answerText(card(), 1)).toBe('[card answer: B. Make changes first]')
    expect(answerWords('[card answer: B. Make changes first]')).toBe('B. Make changes first')
    expect(answerWords('[card answer: B. Make changes first] and more')).toBeNull()
  })
  test('a list preview or journal says the tapped choice, not the bracketed form', () => {
    expect(spokenText('in', '[card answer: A. Yes, post it]')).toBe('A. Yes, post it')
    expect(spokenText('out', '[card answer: A. Yes, post it]')).toBe('[card answer: A. Yes, post it]')
  })
})

describe('cardState and openCard', () => {
  const q: CardLine = { id: 'c1', direction: 'out', text: decisionText(card()), decision: card() }
  test('unanswered while the person has said nothing after it', () => {
    expect(cardState([q], 'c1')).toEqual({ answered: false })
    expect(cardState([q, { id: 'o2', direction: 'out', text: 'also' }], 'c1')).toEqual({ answered: false })
  })
  test('a tap answers it with that choice', () => {
    const a: CardLine = { id: 'a1', direction: 'in', text: answerText(card(), 0), replyTo: 'c1', choice: 0 }
    expect(tappedChoice(a, 'c1')).toBe(0)
    expect(cardState([q, a], 'c1')).toEqual({ answered: true, by: 'a1', choice: 0 })
  })
  test('anything typed after it answers it too, with their words', () => {
    expect(cardState([q, { id: 't1', direction: 'in', text: 'Wait until Friday' }], 'c1')).toEqual({ answered: true, by: 't1', text: 'Wait until Friday' })
  })
  test('the composer hint: only while an unanswered card is the newest line', () => {
    expect(openCard([q])).toBe('c1')
    expect(openCard([q, { id: 't1', direction: 'in', text: 'no' }])).toBeNull()
    expect(openCard([q, { id: 'o2', direction: 'out', text: 'one more thing' }])).toBeNull()
    expect(openCard([{ id: 'o1', direction: 'out', text: 'hello' }])).toBeNull()
    expect(openCard([])).toBeNull()
  })
})

// ---------------------------------------------------------------- the ask tool

describe('the ask tool', () => {
  test('its schema: thread, question and choices required; at most 3 choices', () => {
    expect(ASK_TOOL.name).toBe('ask')
    expect(ASK_TOOL.inputSchema.required).toEqual(['thread', 'question', 'choices'])
    expect(ASK_TOOL.inputSchema.properties.choices.maxItems).toBe(3)
    expect(ASK_TOOL.inputSchema.properties.recommended.enum).toEqual(['A', 'B', 'C'])
  })
  test('posting a card writes one "out" line holding the card', async () => {
    const lines: { thread: string; rec: Record<string, unknown> }[] = []
    const r = await runAsk({ thread: 'voice', ...NEWSLETTER }, {
      append: async (thread, rec) => { lines.push({ thread, rec: rec as Record<string, unknown> }) },
      sanitize: t => t, now: () => new Date('2026-12-07T15:00:00Z'), newId: () => 'c0ffee01',
    })
    expect(r.isError).toBeUndefined()
    expect(r.content[0]!.text).toContain('id c0ffee01')
    expect(lines).toEqual([{ thread: 'voice', rec: { direction: 'out', text: decisionText(card()), ts: '2026-12-07T15:00:00.000Z', id: 'c0ffee01', decision: card() } }])
  })
  test('a bad card is refused and nothing is written', async () => {
    let wrote = false
    const r = await runAsk({ thread: 'voice', question: 'Q?', choices: ['a', 'b', 'c', 'd'] }, { append: async () => { wrote = true }, sanitize: t => t })
    expect(r.isError).toBe(true)
    expect(r.content[0]!.text).toStartWith('ask: ')
    expect(wrote).toBe(false)
  })
  test('the canvas tool sends decisions to `ask` and keeps bigger views', () => {
    expect(CANVAS_TOOL.description).toContain('`ask`')
    expect(CANVAS_TOOL.description).not.toContain('A DECISION CARD')
    expect(CANVAS_TOOL.description).toContain('BIGGER VIEWS')
  })
})

// ---------------------------------------------------------------- the answer route

describe('POST …/threads/<tid>/answer', () => {
  const setup = async () => {
    const botDir = join(home, 'checkouts', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
  }
  const post = (body: unknown) =>
    new Request('http://h/api/chat/helperbot/threads/voice/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const ask = () => appendThreadLine(home, 'helperbot', 'voice', { direction: 'out' as const, text: decisionText(card()), ts: new Date().toISOString(), id: 'c0ffee01', decision: card() })

  test('a tap is posted back once: the person\'s line replying to the card; a second tap is refused', async () => {
    const web = await setup()
    await ask()
    const r = (await web(post({ card: 'c0ffee01', choice: 0 })))!
    expect(r.status).toBe(200)
    const again = (await web(post({ card: 'c0ffee01', choice: 1 })))!
    expect(again.status).toBe(409)
    const lines = await readThread(home, 'helperbot', 'voice')
    expect(lines.length).toBe(2)
    expect(lines[1]).toMatchObject({ direction: 'in', text: '[card answer: A. Yes, post it]', replyTo: 'c0ffee01', choice: 0 })
    // Read back over the route, the card and its answer carry their fields.
    const read = (await (await web(new Request('http://h/api/chat/helperbot/threads/voice')))!.json()) as { messages: CardLine[] }
    expect(cardState(read.messages, 'c0ffee01')).toMatchObject({ answered: true, choice: 0 })
  })
  test('two taps at once: exactly one is taken', async () => {
    const web = await setup()
    await ask()
    const [a, b] = await Promise.all([web(post({ card: 'c0ffee01', choice: 0 })), web(post({ card: 'c0ffee01', choice: 1 }))])
    expect([a!.status, b!.status].sort()).toEqual([200, 409])
    expect((await readThread(home, 'helperbot', 'voice')).length).toBe(2)
  })
  test('after a typed answer the card takes no tap', async () => {
    const web = await setup()
    await ask()
    await appendMessage(home, 'helperbot', 'voice', 'in', 'Hold it until Friday')
    expect((await web(post({ card: 'c0ffee01', choice: 0 })))!.status).toBe(409)
  })
  test('not a card, not a choice of it, not a message', async () => {
    const web = await setup()
    await ask()
    const plain = await appendMessage(home, 'helperbot', 'voice', 'out', 'hello')
    expect((await web(post({ card: plain.id, choice: 0 })))!.status).toBe(404)
    expect((await web(post({ card: 'ffff0000', choice: 0 })))!.status).toBe(404)
    expect((await web(post({ card: 'c0ffee01', choice: 2 })))!.status).toBe(400)
    expect((await web(post({ card: 'c0ffee01', choice: '0' })))!.status).toBe(400)
    expect((await web(post({ card: '../x', choice: 0 })))!.status).toBe(400)
    expect((await web(new Request('http://h/api/chat/helperbot/threads/voice/answer')))!.status).toBe(405)
    expect((await readFile(threadPath(home, 'helperbot', 'voice'), 'utf8')).trim().split('\n').length).toBe(2)
  })
})

needs('listen').describe('remote proxy: …/answer', () => {
  const servers: { stop: (f?: boolean) => void }[] = []
  afterEach(() => { for (const s of servers.splice(0)) s.stop(true) })
  test('only { card, choice } cross; a malformed one never reaches the peer', async () => {
    const seen: { path: string; body: string }[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) { seen.push({ path: new URL(req.url).pathname, body: await req.text() }); return Response.json({ ok: true, id: 'abc12345', thread: 'voice' }) } })
    servers.push(server)
    const peer: RemotePeer = { name: 'otherhost', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
    const ADDR = { bot: 'helperbot', host: 'otherhost', address: 'helperbot@otherhost' }
    const call = (body: unknown) => {
      const rest = 'threads/voice/answer'
      const url = new URL(`http://this-host/api/chat/helperbot%40otherhost/${rest}`)
      return proxy.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), url, ADDR, rest)
    }
    expect((await call({ card: 'c0ffee01', choice: 1, extra: 'smuggled' })).status).toBe(200)
    expect(seen).toEqual([{ path: '/api/chat/helperbot/threads/voice/answer', body: JSON.stringify({ card: 'c0ffee01', choice: 1 }) }])
    expect((await call({ card: '../x', choice: 1 })).status).toBe(400)
    expect((await call({ card: 'c0ffee01', choice: 1.5 })).status).toBe(400)
    expect(seen.length).toBe(1)
  })
})

// ---------------------------------------------------------------- the web channel, run for real

describe('web channel server (stdio MCP): ask, then a tap', () => {
  test('the bot lists `ask`, posts a card, and hears the tap as a reply to it', async () => {
    const BOT = 'helperbot'
    await appendMessage(home, BOT, 'voice', 'in', 'Is the newsletter piece ready?')
    await writeFile(join(home, 'channels', BOT, 'web', '.server-state.json'), JSON.stringify({ processed: { voice: 1 } }))
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home })
    try {
      const init = (await s.handshake()) as { instructions?: string }
      expect(init.instructions).toContain('`ask` tool')
      const tools = (await s.call('tools/list')) as { tools: { name: string }[] }
      expect(tools.tools.map(t => t.name)).toContain('ask')
      const r = (await s.call('tools/call', { name: 'ask', arguments: { thread: 'voice', ...NEWSLETTER } })) as { isError?: boolean; content: { text: string }[] }
      expect(r.isError).toBeUndefined()
      const lines = await readThread(home, BOT, 'voice')
      const posted = lines.at(-1)!
      expect(parseDecision(posted.decision)).toEqual(card())

      const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
      await mkdir(join(home, 'bots'), { recursive: true })
      await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${join(home, 'checkouts', BOT)}\n`)
      await mkdir(join(home, 'checkouts', BOT), { recursive: true })
      const tap = (await web(new Request(`http://h/api/chat/${BOT}/threads/voice/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ card: posted.id, choice: 0 }) })))!
      expect(tap.status).toBe(200)
      const notes = () => s.delivered() as { content: string; meta: Record<string, string> }[]
      await s.until(() => notes().length >= 1, 'the tap')
      expect(notes()[0]!.content).toBe(`[replying to your earlier message: "${decisionText(card()).replace(/\n/g, ' ')}"]\n[card answer: A. Yes, post it]`)
      expect(notes()[0]!.meta).toMatchObject({ thread: 'voice', reply_to: posted.id })
      expect(notes().length).toBe(1)
    } finally {
      await s.stop()
    }
  })
})

// ---------------------------------------------------------------- the card on the page

describe('DecisionCard and the chat', () => {
  const draw = (state: object, o: object = {}) => renderToStaticMarkup(createElement(DecisionCard, { decision: card(), state, onAnswer: async () => {}, ...o }))
  test('unanswered: the question as a heading, lettered choices, the recommended one filled, and Something else', () => {
    const html = draw({ answered: false })
    expect(html).toContain('role="heading"')
    expect(html).toContain('Post this to the garden club newsletter now?')
    expect(html).toContain('data-choice="A"')
    expect(html).toContain('data-choice="B"')
    expect(html).not.toContain('data-choice="C"')
    expect(html).toContain('Something else')
    expect(html).not.toContain('disabled=""')
    expect(html.match(/data-variant="default"/g)?.length).toBe(1)
  })
  test('answered by a tap: its choice shown as the answer, every button off, no Something else', () => {
    const html = draw({ answered: true, by: 'a1', choice: 1 })
    expect(html).toContain('Your answer')
    expect(html.match(/disabled=""/g)?.length).toBe(2)
    expect(html).toContain('aria-pressed="true"')
    expect(html).not.toContain('Something else')
  })
  test('answered by typing: their words, every button off', () => {
    const html = draw({ answered: true, by: 't1', text: 'Hold it until Friday' })
    expect(html).toContain('You answered in the chat')
    expect(html).toContain('Hold it until Friday')
    expect(html.match(/disabled=""/g)?.length).toBe(2)
  })
  test('in the thread: drawn inline, and the composer hint only while it is the open card', () => {
    const q = { id: 'c0ffee01', direction: 'out', text: decisionText(card()), ts: '2026-12-07T15:00:00.000Z', decision: card() }
    const thread = (lines: object[]) => renderToStaticMarkup(createElement(ChatThread, { bot: 'helperbot', thread: 'voice', lines, live: true, composer: true }))
    const open = thread([q])
    expect(open).toContain('data-testid="decision-card"')
    expect(open).toContain(`placeholder="${ANSWER_HINT}"`)
    const tapped = thread([q, { id: 'a1', direction: 'in', text: answerText(card(), 0), ts: '2026-12-07T15:01:00.000Z', replyTo: 'c0ffee01', choice: 0 }])
    expect(tapped).not.toContain(ANSWER_HINT)
    expect(tapped).toContain('Your answer')
    // The tap's own line is not drawn again as a bubble: the card says it.
    expect(tapped).not.toContain('[card answer:')
  })
})
