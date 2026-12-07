// The tab's title, icon count and sound rules for replies that wait (ui/reply-alert.ts), and the one
// unread count they read (ui/chat-seen.ts). Pure, with an injected clock.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { markSeen, onSeen, totalUnread, unreadByBot } from '../src/ui/chat-seen.ts'
import { appBadge, baseTitle, iconText, readSoundSetting, risen, SOUND_GAP_MS, soundDue, tabTitle, writeSoundSetting, type SoundInput } from '../src/ui/reply-alert.ts'

describe('title and counts', () => {
  test('the title gets a count in front, and loses it at zero', () => {
    expect(tabTitle('See Your AI', 3)).toBe('(3) See Your AI')
    expect(tabTitle('See Your AI', 0)).toBe('See Your AI')
    expect(tabTitle('(3) See Your AI', 5)).toBe('(5) See Your AI')
    expect(tabTitle('(3) See Your AI', 0)).toBe('See Your AI')
    expect(tabTitle('See Your AI', 150)).toBe('(99+) See Your AI')
    expect(baseTitle('(99+) See Your AI')).toBe('See Your AI')
  })
  test('the icon text and the app badge', () => {
    expect([0, 1, 9, 10, 40].map(iconText)).toEqual(['', '1', '9', '9+', '9+'])
    expect([0, 4, 500].map(appBadge)).toEqual([null, 4, 99])
  })
  test('the total is the per-device unread count, summed over bots', () => {
    const bots = [
      { bot: 'helperbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:00:00Z', replies: 2 } },
      { bot: 'researchbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:00:00Z', replies: 1 } },
      { bot: 'quietbot', lastChat: { direction: 'in' as const, ts: '2026-12-02T10:00:00Z', replies: 0 } },
      { bot: 'newbot' },
    ]
    const by = unreadByBot(bots, { helperbot: '2026-12-02T09:00:00Z', researchbot: '2026-12-02T10:00:00Z' })
    expect(by).toEqual({ helperbot: 2 })
    expect(totalUnread(by)).toBe(2)
    expect(totalUnread({})).toBe(0)
  })
})

describe('what landed', () => {
  test('the first look is a baseline; later rises name the bot', () => {
    expect(risen(null, { helperbot: 2 })).toEqual([])
    expect(risen({ helperbot: 1 }, { helperbot: 2, researchbot: 1 })).toEqual(['helperbot', 'researchbot'])
    expect(risen({ helperbot: 2 }, { helperbot: 2 })).toEqual([])
    expect(risen({ helperbot: 2 }, {})).toEqual([])
  })
})

describe('when a sound is due', () => {
  const base: SoundInput = { enabled: true, landed: ['helperbot'], hidden: true, viewing: null, inCall: false, lastAt: null, now: 100_000 }
  test('off by default and in the setting', () => {
    const kv = memoryKV()
    expect(readSoundSetting(kv)).toBe(false)
    writeSoundSetting(kv, true)
    expect(readSoundSetting(kv)).toBe(true)
    writeSoundSetting(kv, false)
    expect(readSoundSetting(kv)).toBe(false)
    expect(soundDue({ ...base, enabled: false })).toBe(false)
  })
  test('a reply in a hidden tab, or in another chat, plays one', () => {
    expect(soundDue(base)).toBe(true)
    expect(soundDue({ ...base, hidden: false, viewing: 'researchbot' })).toBe(true)
  })
  test('not for the chat in view, not with nothing landed, never in a call', () => {
    expect(soundDue({ ...base, hidden: false, viewing: 'helperbot' })).toBe(false)
    expect(soundDue({ ...base, landed: [] })).toBe(false)
    expect(soundDue({ ...base, inCall: true })).toBe(false)
    // hidden wins over "in view": nobody is looking at it
    expect(soundDue({ ...base, viewing: 'helperbot' })).toBe(true)
  })
  test('at most one sound per gap, by the injected clock', () => {
    expect(soundDue({ ...base, lastAt: 100_000 - SOUND_GAP_MS + 1 })).toBe(false)
    expect(soundDue({ ...base, lastAt: 100_000 - SOUND_GAP_MS })).toBe(true)
    expect(soundDue({ ...base, landed: ['a', 'b', 'c'], lastAt: 99_000 })).toBe(false)
  })
})

test('marking a chat seen tells listeners, and not when nothing moved', () => {
  const kv = memoryKV()
  let n = 0
  const off = onSeen(() => { n++ })
  markSeen(kv, 'helperbot', '2026-12-02T10:00:00Z')
  markSeen(kv, 'helperbot', '2026-12-02T09:00:00Z')
  expect(n).toBe(1)
  off()
  markSeen(kv, 'helperbot', '2026-12-02T11:00:00Z')
  expect(n).toBe(1)
})
