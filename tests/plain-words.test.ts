// A reply as plain words (src/lib/core/plain-words.ts), and each place that shows one as a line.

import { describe, expect, test } from 'bun:test'
import { plainWords, stripMarkdown } from '../src/lib/core/plain-words.ts'
import { feedItemOf } from '../src/chat/feed.ts'
import { pushFor } from '../src/notifications/push.ts'
import { fromChannelItem } from '../src/lib/claude/last-activity.ts'
import { previewOf } from '../src/ui/unread-glance.ts'

const REPLY = '**Yes, both parts worked.** See [the notes](https://example.com/a_(b)) and `npm test`.'
const PLAIN = 'Yes, both parts worked. See the notes and npm test.'

describe('plain words', () => {
  test.each([
    [REPLY, PLAIN],
    ['## Done\n- one\n- *two*\n> and __three__\n1. ~~four~~', 'Done one two and three four'],
    ['**Yes, both\nparts** ***worked***', 'Yes, both parts worked'],
    ['![a chart](chart.png) ready\n\n---\n\nbye', 'a chart ready bye'],
    ['run `a_*b*` now\n```sh\necho "**x**"\n```', 'run a_*b* now echo "**x**"'],
    ['not \\*emphasis\\*', 'not *emphasis*'],
  ])('%s', (md, plain) => expect(stripMarkdown(md)).toBe(plain))

  test.each(['2 * 3 * 4 = 24', '2*3*4', '2 ** 8', 'a file_name_here', 'open __init__.py', 'src/*.ts and lib/*', '*.ts and *.js', 'x > 5 and #hashtag', 'a [b] (c)'])(
    'only looks like Markdown: %s', text => expect(stripMarkdown(text)).toBe(text))

  test.each(['**a ', '*a ', '_a ', '~~a ', '***a ', '[', '![a'])('a long message of unclosed %s does not hold up the server', mark => {
    const began = performance.now()
    plainWords(mark.repeat(25_000))
    expect(performance.now() - began).toBeLessThan(1_000)
  })

  test('plainWords keeps the lines', () => expect(plainWords('# A\n- b')).toBe('A\nb'))
})

describe('a reply shown as a line', () => {
  const item = () => feedItemOf('helperbot', 'voice', { direction: 'out', id: 'm1', ts: '2030-01-01T00:00:00Z', text: REPLY })!

  test('the notification, on the app and the web', () => {
    expect(item().text).toBe(PLAIN)
    expect(pushFor({ seq: 1, ...item() })!.body).toBe(PLAIN)
  })

  test('the lists', () => {
    expect(fromChannelItem({ source: 'telegram', direction: 'out', text: REPLY, ts: '2030-01-01T00:00:00Z' } as never).text).toBe(PLAIN)
    expect(previewOf({ text: REPLY })).toBe(PLAIN)
  })
})
