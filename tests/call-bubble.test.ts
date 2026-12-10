// The floating call bubble (src/ui/call-bubble.ts, components/CallBubble.tsx): when it shows, how the time
// reads, and that Hang up is the one existing end-call path (sdk.live.stop).

import { describe, expect, test } from 'bun:test'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { bubbleHref, bubbleTime, bubbleVisible } from '../src/ui/call-bubble.ts'

const ui = (f: string) => import(`../src/ui/${f}`) // a computed path: this program has no DOM lib
const { CallBubbleView } = (await ui('components/CallBubble.tsx')) as {
  CallBubbleView: (p: { bot: string; ms: number | null; onOpen: () => void; onHangUp: () => void }) => ReactElement
}

const base = { liveOn: true, talkPage: false, embed: false, bot: 'helperbot' }

describe('when the bubble shows', () => {
  test('on another page while a call is live', () => expect(bubbleVisible(base)).toBe(true))
  test('not with no call', () => expect(bubbleVisible({ ...base, liveOn: false })).toBe(false))
  test('not on the call page itself', () => expect(bubbleVisible({ ...base, talkPage: true })).toBe(false))
  test('not in the canvas frame, or with no agent', () => {
    expect(bubbleVisible({ ...base, embed: true })).toBe(false)
    expect(bubbleVisible({ ...base, bot: null })).toBe(false)
  })
})

describe('the time and the way back', () => {
  test('minutes and seconds, then hours', () => {
    expect(bubbleTime(0)).toBe('0:00')
    expect(bubbleTime(null)).toBe('0:00')
    expect(bubbleTime(65_000)).toBe('1:05')
    expect(bubbleTime(3_729_000)).toBe('1:02:09')
  })
  test('goes to Talk for that agent', () => expect(bubbleHref('helperbot')).toBe('/talk?bot=helperbot'))
})

/** Every element in a tree whose props include `aria-label`. */
function labelled(node: ReactNode, out: Array<{ label: string; props: Record<string, unknown> }> = []) {
  if (!isValidElement(node)) return out
  const props = node.props as Record<string, unknown>
  if (typeof props['aria-label'] === 'string') out.push({ label: props['aria-label'], props })
  const kids = props.children as ReactNode
  for (const k of Array.isArray(kids) ? kids : [kids]) labelled(k, out)
  return out
}

describe('the bubble', () => {
  const log: string[] = []
  const view = CallBubbleView({ bot: 'helperbot', ms: 65_000, onOpen: () => log.push('open'), onHangUp: () => log.push('hangup') })
  test('shows the time and the agent', () => {
    const html = renderToStaticMarkup(view)
    expect(html).toContain('1:05')
    expect(html).toContain('Call with helperbot')
  })
  test('tap goes back to the call; Hang up hangs up', () => {
    const parts = labelled(view)
    ;(parts.find(p => p.label.startsWith('Back to the call'))!.props.onClick as () => void)()
    ;(parts.find(p => p.label === 'Hang up')!.props.onClick as () => void)()
    expect(log).toEqual(['open', 'hangup'])
  })
})

test('the wrapper ends the call through sdk.live.stop', async () => {
  const src = await Bun.file(new URL('../src/ui/components/CallBubble.tsx', import.meta.url)).text()
  expect(src).toContain('sdk.live.stop()')
})
