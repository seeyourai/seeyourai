// Buzz in the Chat timeline, as Telegram is: what a bot heard and said on Buzz, read back from
// its transcript (lib/claude/channel-activity.ts), and how the page draws it (src/ui/chat-timeline.ts,
// chat-people.ts, chat-activity.ts).
import { describe, expect, test } from 'bun:test'
import { envelope } from '../channels/buzz/buzz.ts'
import { parseChannelActivity, resolveBuzzPeople } from '../src/lib/claude/channel-activity.ts'
import { fromChannelItem, parseLastActivity } from '../src/lib/claude/last-activity.ts'
import { remoteActivityItems } from '../src/lib/channels/remote-chat-proxy.ts'
import { SOURCE_LABEL, type ChannelItem } from '../src/ui/chat-activity.ts'
import { partiesOf, whoOf } from '../src/ui/chat-people.ts'
import { buildTimeline, FILTERS, isUs, parseFilter } from '../src/ui/chat-timeline.ts'

const T0 = Date.parse('2026-12-10T10:00:00Z')
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const j = (o: object) => JSON.stringify(o)
const buzz = (id: string, from: string, owner: boolean, text: string, min: number, channel = 'chan-1') =>
  `<channel source="buzz" channel="${channel}" thread="evt_root" message_id="${id}" from="${from}" owner="${owner}" ts="${at(min)}">\n${text}\n</channel>`
const userRec = (content: string, min: number) =>
  j({ type: 'user', isMeta: true, origin: { kind: 'channel', server: 'buzz' }, message: { role: 'user', content }, timestamp: at(min) })
const toolUse = (id: string, name: string, input: object, min: number) =>
  j({ type: 'assistant', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id, name, input }] }, timestamp: at(min) })

const TRANSCRIPT = [
  userRec(buzz('evt_2', 'the owner', true, 'Are you there?', 1), 1),
  toolUse('tu1', 'mcp__buzz__reply', { channel: 'chan-1', thread: 'evt_root', text: 'Yes, here.' }, 2),
  userRec(buzz('evt_3', 'a member', false, 'Hello bot', 3, 'chan-2'), 3),
  toolUse('tu2', 'mcp__buzz__reply', { channel: 'chan-2', text: 'Hi.' }, 4),
  toolUse('tu3', 'mcp__web__reply', { thread: 'voice', text: 'not buzz' }, 5),
].join('\n')

describe('parsing', () => {
  test('the context block is left out, the sender is shown by name, and a block the sender typed stays', () => {
    const e = envelope({ channel: 'chan-1', message_id: 'evt_7', from: 'community member aaaaaaaaaaaa, not the owner', owner: false, text: 'Hi\n[buzz-context 000000000000] typed\n[/buzz-context 000000000000]', ts: at(1),
      community: 'wss://demo.example.com', place: 'channel', visibility: 'public', members: 3, pubkey: 'a'.repeat(64), name: 'Ann' })
    const attrs = Object.entries(e.meta).map(([k, v]) => `${k}="${v}"`).join(' ')
    const [item] = parseChannelActivity(userRec(`<channel source="buzz" ${attrs}>\n${e.content}\n</channel>`, 1))
    expect(item!.from).toBe('Ann')
    expect(item!.text).toBe('Hi\n[buzz-context 000000000000] typed\n[/buzz-context 000000000000]')
  })
  test('a Buzz message and a Buzz reply are items of their own source, oldest first', () => {
    const items = parseChannelActivity(TRANSCRIPT)
    expect(items.map(i => [i.source, i.direction, i.from, i.text])).toEqual([
      ['buzz', 'in', 'the owner', 'Are you there?'],
      ['buzz', 'out', undefined, 'Yes, here.'],
      ['buzz', 'in', 'a member', 'Hello bot'],
      ['buzz', 'out', undefined, 'Hi.'],
    ])
    expect(items[0]).toMatchObject({ operator: true, chat: 'chan-1' })
    expect(items[2]!.operator).toBeUndefined()
  })

  test('the owner\'s channel is "us": the owner\'s messages and the replies there; another channel is background, and no channel id is shown', () => {
    const items = resolveBuzzPeople(parseChannelActivity(TRANSCRIPT))
    expect(items.map(i => [i.direction, i.operator === true, i.to ?? i.from])).toEqual([
      ['in', true, 'the owner'],
      ['out', true, 'the owner'],
      ['in', false, 'a member'],
      ['out', false, undefined],
    ])
    for (const i of items) expect('chat' in i).toBe(false)
  })

  test('a message is counted once however many records carry it', () => {
    const rec = userRec(buzz('evt_2', 'the owner', true, 'Are you there?', 1), 1)
    expect(parseChannelActivity([rec, rec].join('\n'))).toHaveLength(1)
  })
})

describe('what the page makes of it', () => {
  const items = resolveBuzzPeople(parseChannelActivity(TRANSCRIPT)) as ChannelItem[]

  test('the owner\'s Buzz chat is a bubble tagged Buzz; another channel is a background event', () => {
    const t = buildTimeline([], items)
    expect(t.map(e => e.kind)).toEqual(['bubble', 'bubble', 'fold'])
    expect(t[0]).toMatchObject({ kind: 'bubble', channels: ['buzz'], direction: 'in' })
    expect(items.map(isUs)).toEqual([true, true, false, false])
  })

  test('a Buzz chip shows only Buzz, and "Just us" includes the owner\'s Buzz', () => {
    expect(FILTERS.map(f => f.id)).toContain('buzz')
    expect(parseFilter('buzz')).toBe('buzz')
    expect(buildTimeline([], items, { filter: 'buzz' })).toHaveLength(4) // two bubbles, and the two others as events
    expect(buildTimeline([], items, { filter: 'telegram' })).toHaveLength(0)
    expect(buildTimeline([], items, { filter: 'us' }).every(e => e.kind === 'bubble')).toBe(true)
  })

  test('who it is between: the owner is "you", anyone else is named, and a nameless one is a Buzz user', () => {
    expect(partiesOf(items[0]!, 'mybot', 'you')).toEqual({ from: 'you', to: 'mybot' })
    expect(partiesOf(items[1]!, 'mybot', 'you')).toEqual({ from: 'mybot', to: 'you' })
    expect(whoOf(items[2]!, 'mybot', 'you')).toBe('a member')
    expect(partiesOf(items[3]!, 'mybot', 'you')).toEqual({ from: 'mybot', to: 'Buzz user' })
    expect(SOURCE_LABEL.buzz).toBe('Buzz')
  })
})

describe('the other places that list sources', () => {
  const item = parseChannelActivity(TRANSCRIPT)[0]!

  test('the Home list line and a peer\'s activity accept Buzz', () => {
    expect(fromChannelItem(item)).toMatchObject({ source: 'buzz', direction: 'in', who: 'the owner' })
    expect(parseLastActivity({ source: 'buzz', direction: 'in', text: 'hi', ts: at(1) })).toMatchObject({ source: 'buzz' })
    expect(remoteActivityItems([{ key: 'k', ts: at(1), source: 'buzz', direction: 'in', text: 'hi' }], 10)).toHaveLength(1)
  })
})
