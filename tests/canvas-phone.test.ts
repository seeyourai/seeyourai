// The canvas on a phone: which layer is up, the chip's and strip's words, and a canvas tap in the
// chat. Pure rules and the page's store; no DOM, no clock.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { applyShow, emptyCanvas, formatTap, type CanvasState } from '../src/lib/channels/canvas.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { phoneLayer, chipLabel, stripText, oneLine, parseTap, tapRowText, buttonLabel } = (await ui('canvas/phone.ts')) as typeof import('../src/ui/canvas/phone.ts')
const { createCanvasStore, shown } = (await ui('canvas/store.ts')) as typeof import('../src/ui/canvas/store.ts')

const T0 = new Date('2026-12-05T10:00:00.000Z')
const A2UI = [
  { version: '1.0', createSurface: { surfaceId: 's1' } },
  { version: '1.0', updateComponents: { surfaceId: 's1', components: [
    { id: 'root', component: 'Column', children: ['b2'] },
    { id: 'b2', component: 'Button', child: 't2', action: { event: { name: 'open', context: { item: 'dentist' } } } },
    { id: 't2', component: 'Text', text: 'Confirm the dentist' },
  ] } },
]
const show = (prev: CanvasState | undefined, input: object, at = T0): CanvasState => {
  const r = applyShow(prev ?? emptyCanvas('helperbot'), input, at)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

describe('which layer a phone shows', () => {
  test('nothing up, or closed: no layer', () => {
    expect(phoneLayer(false, 3, 0)).toBe('none')
    expect(phoneLayer(false, 3, 3)).toBe('none')
  })
  test('something up and Chat never chosen: the canvas', () => {
    expect(phoneLayer(true, 1, 0)).toBe('canvas')
  })
  test('Chat chosen at this rev: the chat; a newer rev: the canvas again', () => {
    expect(phoneLayer(true, 4, 4)).toBe('chat')
    expect(phoneLayer(true, 5, 4)).toBe('canvas')
  })
})

describe('the layer through the store', () => {
  const layer = (store: ReturnType<typeof createCanvasStore>) => {
    const s = store.get('helperbot')
    return s ? phoneLayer(shown(s, store.closedRev('helperbot')), s.rev, store.chatRev('helperbot')) : 'none'
  }
  test('Chat, then the chip back, then Chat again', () => {
    const store = createCanvasStore(memoryKV())
    store.publish('helperbot', show(undefined, { view: '/schedules' }))
    expect(layer(store)).toBe('canvas')
    store.showChat('helperbot')
    expect(layer(store)).toBe('chat')
    store.showCanvas('helperbot')
    expect(layer(store)).toBe('canvas')
  })
  test('a new show from the bot flips back to the canvas, in place updates too', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = show(undefined, { title: 'Today', a2ui: A2UI })
    store.publish('helperbot', s1)
    store.showChat('helperbot')
    expect(layer(store)).toBe('chat')
    store.publish('helperbot', show(s1, { a2ui: [{ version: '1.0', updateDataModel: { surfaceId: 's1', value: { n: 1 } } }] }, new Date(T0.getTime() + 1000)))
    expect(layer(store)).toBe('canvas')
  })
  test('closing is still by rev: closed, then Chat or not, nothing shows until a new show', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = show(undefined, { view: '/schedules' })
    store.publish('helperbot', s1)
    store.close('helperbot')
    expect(layer(store)).toBe('none')
    store.showChat('helperbot')
    expect(layer(store)).toBe('none')
    store.publish('helperbot', show(s1, { view: '/activity' }, new Date(T0.getTime() + 1000)))
    expect(layer(store)).toBe('canvas')
  })
  test('the choice is per bot, and not kept across a reload', () => {
    const kv = memoryKV()
    const store = createCanvasStore(kv)
    store.publish('helperbot', show(undefined, { view: '/schedules' }))
    store.publish('otherbot', { ...show(undefined, { view: '/schedules' }), bot: 'otherbot' })
    store.showChat('helperbot')
    expect(store.chatRev('otherbot')).toBe(0)
    const again = createCanvasStore(kv)
    again.publish('helperbot', show(undefined, { view: '/schedules' }))
    expect(layer(again)).toBe('canvas')
  })
  test('showChat with nothing published, and showCanvas without a choice, change nothing', () => {
    const store = createCanvasStore(memoryKV())
    let n = 0
    store.subscribe(() => { n++ })
    store.showChat('helperbot')
    store.showCanvas('helperbot')
    expect(n).toBe(0)
  })
})

describe('the chip and the strip', () => {
  test('the chip names the canvas', () => {
    expect(chipLabel('This afternoon')).toBe('Showing: This afternoon')
    expect(chipLabel(undefined)).toBe('Showing: canvas')
    expect(chipLabel('  ')).toBe('Showing: canvas')
  })
  test('the strip is who and one line', () => {
    expect(stripText({ direction: 'out', text: 'Done.\n\nI will ping you at 4:00.' }, 'helperbot')).toEqual({ who: 'helperbot', text: 'Done. I will ping you at 4:00.' })
    expect(stripText({ direction: 'in', text: 'Thanks' }, 'helperbot')).toEqual({ who: 'you', text: 'Thanks' })
    expect(stripText(undefined, 'helperbot')).toBeNull()
    expect(stripText({ direction: 'in', text: '   ' }, 'helperbot')).toBeNull()
  })
  test('a picture is named, not shown as its marker', () => {
    expect(oneLine('look [attached image: /x/y.jpg]')).toBe('look 📷 photo')
  })
  test('a tap as the last message reads as the slim row does', () => {
    const tap = formatTap({ name: 'open', sourceComponentId: 'b2', context: { item: 'dentist' } })
    expect(stripText({ direction: 'in', text: tap }, 'helperbot', A2UI)).toEqual({ who: 'you', text: 'Tapped: Confirm the dentist' })
    // the bot saying the same words is not a tap
    expect(stripText({ direction: 'out', text: tap }, 'helperbot', A2UI)?.text).toBe(tap)
  })
})

describe('a canvas tap in the chat', () => {
  const taps = [
    { name: 'open', sourceComponentId: 'b2', context: { item: 'dentist' } },
    { name: 'open', sourceComponentId: 'b2', context: {} },
    { name: 'pick', sourceComponentId: 'b_3', context: { a: 1, b: ['x', 'y'], c: { d: null } } },
    { name: 'turn on lights', sourceComponentId: 'b1', context: { room: 'kitchen' } },
    { name: 'a\nb', sourceComponentId: 'x', context: {} },
  ]
  test('what the canvas sends parses back (round trip)', () => {
    for (const t of taps) {
      const got = parseTap(formatTap(t))
      expect(got).not.toBeNull()
      expect(formatTap({ name: got!.name, sourceComponentId: got!.componentId, context: got!.context ?? {} })).toBe(formatTap(t))
    }
    expect(parseTap(formatTap(taps[0]!))).toEqual({ name: 'open', componentId: 'b2', context: { item: 'dentist' } })
    expect(parseTap(formatTap(taps[1]!))).toEqual({ name: 'open', componentId: 'b2' })
    expect(parseTap(formatTap(taps[3]!))).toEqual({ name: 'turn on lights', componentId: 'b1', context: { room: 'kitchen' } })
  })
  test('a context cut short by the sender is still a tap', () => {
    const long = formatTap({ name: 'open', sourceComponentId: 'b2', context: { text: 'x'.repeat(5000) } })
    expect(long.endsWith('…]')).toBe(true)
    expect(parseTap(long)).toEqual({ name: 'open', componentId: 'b2' })
  })
  test('something a person typed that only looks like one stays a message', () => {
    const real = formatTap(taps[0]!)
    for (const typed of [
      `${real} thanks`,
      `ok ${real}`,
      real.replace('canvas tap', 'canvas  tap'),
      real.replace('[canvas', '[Canvas'),
      real.replace(' — ', ' - '),
      real.replace('{"item":"dentist"}', '{ "item": "dentist" }'),
      real.replace('{"item":"dentist"}', 'not json'),
      real.replace('{"item":"dentist"}', '{}'),
      real.replace('{"item":"dentist"}', '[1]'),
      '[canvas tap: open]',
      '[canvas tap:  on b2]',
      `${real}\n${real}`,
      '',
      'tap',
    ]) expect(parseTap(typed)).toBeNull()
  })
  test('the row names the Button, from the canvas now; else the event', () => {
    const tap = parseTap(formatTap(taps[0]!))!
    expect(tapRowText(tap, A2UI)).toBe('Tapped: Confirm the dentist')
    expect(tapRowText(tap)).toBe('Tapped: open')
    expect(tapRowText(tap, [])).toBe('Tapped: open')
    // a canvas that has moved on: another event on that id, or no such button
    expect(tapRowText({ ...tap, name: 'close' }, A2UI)).toBe('Tapped: close')
    expect(tapRowText({ ...tap, componentId: 'zzz' }, A2UI)).toBe('Tapped: open')
    expect(buttonLabel(A2UI, { name: 'open', componentId: 'root' })).toBeNull()
  })
  test('a later component of the same id wins', () => {
    const later = [...A2UI, { version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 't2', component: 'Text', text: 'Cancel the dentist' }] } }]
    expect(tapRowText({ name: 'open', componentId: 'b2' }, later)).toBe('Tapped: Cancel the dentist')
  })
})
