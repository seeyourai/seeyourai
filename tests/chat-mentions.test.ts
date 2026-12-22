// @mentions in web chat (composer autocomplete + mention chip/link rendering) and @username display
// in agent lists, headers, and Settings.

import { afterEach, describe, expect, test } from 'bun:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BotNames } from '../src/agents/resolve.ts'

const ui = (f: string) => import(`../src/ui/${f}`)

const { registerNames, registeredBotNames, botUsername } = (await ui('bot-identity.ts')) as {
  registerNames: (b: { bot: string; displayName?: string | null; username?: string | null }[]) => void
  registeredBotNames: () => readonly BotNames[]
  botUsername: (bot: string, fallback?: string) => string
}

const { splitMentions, mentionQueryAt, filterMentionCandidates, applyMention, resolveMentionKey } = (await ui('chat-mentions.ts')) as {
  splitMentions: (text: string, bots: readonly BotNames[]) => ({ kind: 'text'; text: string } | { kind: 'mention'; text: string; bot: string; username: string; displayName?: string })[]
  mentionQueryAt: (text: string, cursor: number) => { start: number; end: number; query: string } | null
  filterMentionCandidates: <T extends BotNames>(query: string, bots: readonly T[], limit?: number) => T[]
  applyMention: (text: string, range: { start: number; end: number }, username: string) => { text: string; cursor: number }
  resolveMentionKey: (key: string, opts: { shiftKey?: boolean; isComposing?: boolean; query: string; candidates: readonly BotNames[]; activeIdx: number }) =>
    | { action: 'move'; nextIdx: number }
    | { action: 'pick'; username: string }
    | { action: 'dismiss' }
    | null
}

const { LinkedText } = (await ui('components/LinkedText.tsx')) as {
  LinkedText: ComponentType<{ text: string; links: boolean; bot?: string; bots?: readonly BotNames[] }>
}
const { Markdown } = (await ui('components/Markdown.tsx')) as {
  Markdown: ComponentType<{ text: string; bot?: string; compact?: boolean }>
}

const SAMPLE_BOTS: BotNames[] = [
  { bot: 'helperbot', name: 'helperbot', username: 'gardener', displayName: 'Garden helper' },
  { bot: 'researchbot', name: 'researchbot', username: 'researchbot', displayName: 'Research' },
]

describe('composer @mention autocomplete', () => {
  test('mentionQueryAt finds active @query at start, after space, or after punctuation, and ignores emails', () => {
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, end: 1, query: '' })
    expect(mentionQueryAt('ask @gar', 8)).toEqual({ start: 4, end: 8, query: 'gar' })
    expect(mentionQueryAt('(@res', 5)).toEqual({ start: 1, end: 5, query: 'res' })
    expect(mentionQueryAt('user@ex', 7)).toBeNull()
    expect(mentionQueryAt('helperbot@demo', 14)).toBeNull()
    expect(mentionQueryAt('ask @gar later', 8)).toEqual({ start: 4, end: 8, query: 'gar' })
    expect(mentionQueryAt('ask @gar later', 14)).toBeNull()
  })

  test('filterMentionCandidates matches by username and display name, ranking username matches first', () => {
    expect(filterMentionCandidates('', SAMPLE_BOTS).map(b => b.username)).toEqual(['gardener', 'researchbot'])
    expect(filterMentionCandidates('gar', SAMPLE_BOTS).map(b => b.username)).toEqual(['gardener'])
    expect(filterMentionCandidates('Garden', SAMPLE_BOTS).map(b => b.username)).toEqual(['gardener'])
    expect(filterMentionCandidates('res', SAMPLE_BOTS).map(b => b.username)).toEqual(['researchbot'])
    expect(filterMentionCandidates('helper', SAMPLE_BOTS).map(b => b.username)).toEqual(['gardener'])
    expect(filterMentionCandidates('nobody', SAMPLE_BOTS)).toEqual([])
  })

  test('applyMention inserts @username with trailing space and places cursor after it', () => {
    const r = mentionQueryAt('ping @gar', 9)!
    expect(applyMention('ping @gar', r, 'gardener')).toEqual({ text: 'ping @gardener ', cursor: 15 })

    const mid = mentionQueryAt('ping @gar please', 9)!
    expect(applyMention('ping @gar please', mid, 'gardener')).toEqual({ text: 'ping @gardener please', cursor: 14 })
  })

  test('resolveMentionKey handles ArrowUp/ArrowDown, Tab, Escape, and lets Enter send when query already matches the handle', () => {
    expect(resolveMentionKey('ArrowDown', { query: '', candidates: SAMPLE_BOTS, activeIdx: 0 })).toEqual({ action: 'move', nextIdx: 1 })
    expect(resolveMentionKey('ArrowUp', { query: '', candidates: SAMPLE_BOTS, activeIdx: 0 })).toEqual({ action: 'move', nextIdx: 1 })
    expect(resolveMentionKey('Escape', { query: 'gar', candidates: SAMPLE_BOTS, activeIdx: 0 })).toEqual({ action: 'dismiss' })
    expect(resolveMentionKey('Tab', { query: 'gar', candidates: SAMPLE_BOTS, activeIdx: 0 })).toEqual({ action: 'pick', username: 'gardener' })
    expect(resolveMentionKey('Enter', { query: 'gar', candidates: SAMPLE_BOTS, activeIdx: 0 })).toEqual({ action: 'pick', username: 'gardener' })
    // Full handle already typed: Enter sends instead of swallowing the keypress.
    expect(resolveMentionKey('Enter', { query: 'gardener', candidates: SAMPLE_BOTS, activeIdx: 0 })).toBeNull()
    expect(resolveMentionKey('Enter', { shiftKey: true, query: 'gar', candidates: SAMPLE_BOTS, activeIdx: 0 })).toBeNull()
    expect(resolveMentionKey('Enter', { isComposing: true, query: 'gar', candidates: SAMPLE_BOTS, activeIdx: 0 })).toBeNull()
  })
})

describe('@mention rendering', () => {
  afterEach(() => registerNames([{ bot: 'helperbot', displayName: null, username: null }, { bot: 'researchbot', displayName: null, username: null }]))

  test('splitMentions resolves known usernames and sentence-ending @bot., keeps @bot.com, @bot@host, unknown and old/bounced names plain', () => {
    const parts = splitMentions(
      'Ask @gardener. Not @gardener.example.com, @gardener@demo-host, @nobody, @oldname, user@example.com or helperbot@demo-host.',
      SAMPLE_BOTS,
    )
    expect(parts).toEqual([
      { kind: 'text', text: 'Ask ' },
      { kind: 'mention', text: '@gardener', bot: 'helperbot', username: 'gardener', displayName: 'Garden helper' },
      { kind: 'text', text: '. Not @gardener.example.com, @gardener@demo-host, @nobody, @oldname, user@example.com or helperbot@demo-host.' },
    ])
  })

  test('registerNames excludes remote bots, memoizes by version, and pins #275 no-forwarding on rename', () => {
    registerNames([
      { bot: 'helperbot', displayName: 'Garden helper', username: 'oldbot' },
      { bot: 'helperbot@demo-host', displayName: 'Remote helper', username: 'helperbot' },
    ])
    const first = registeredBotNames()
    expect(registeredBotNames()).toBe(first)
    expect(first.some(b => b.bot === 'helperbot@demo-host')).toBe(false)

    // Rename username to gardener: oldbot no longer resolves (#275 no forwarding).
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: 'gardener' }])
    const after = registeredBotNames()
    expect(after).not.toBe(first)
    expect(splitMentions('ping @oldbot and @gardener', after)).toEqual([
      { kind: 'text', text: 'ping @oldbot and ' },
      { kind: 'mention', text: '@gardener', bot: 'helperbot', username: 'gardener', displayName: 'Garden helper' },
    ])
  })

  test('LinkedText renders known @username as a link chip, keeps unknown and old/bounced names plain, and skips inline code', () => {
    const html = renderToStaticMarkup(createElement(LinkedText, {
      text: 'Hi @gardener, check with @unknown and @oldname (and `@gardener` in code).',
      links: true,
      bots: SAMPLE_BOTS,
    }))
    expect(html).toContain('data-testid="chat-mention"')
    expect(html).toContain('data-mention-bot="helperbot"')
    expect(html).toContain('href="/bot/helperbot"')
    expect(html).toContain('>@gardener</a>')
    expect(html).toContain('@unknown and @oldname')
    expect(html).not.toContain('>@unknown</a>')
    expect(html).not.toContain('>@oldname</a>')
    expect(html).toContain('<code class="chat-inline-code">@gardener</code>')
  })

  test('Markdown renders @mentions from registered bots inside agent messages', () => {
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: 'gardener' }])
    const html = renderToStaticMarkup(createElement(Markdown, {
      text: 'Handing this to @gardener (not @retired).',
      bot: 'researchbot',
      compact: true,
    }))
    expect(html).toContain('href="/bot/helperbot"')
    expect(html).toContain('>@gardener</a>')
    expect(html).toContain('not @retired')
    expect(html).not.toContain('>@retired</a>')
  })
})

describe('@username display in lists, header, and Settings', () => {
  afterEach(() => registerNames([{ bot: 'helperbot', displayName: null, username: null }, { bot: 'otherbot', displayName: null, username: null }]))

  test('Home BotRow shows the display name, and @username on hover only when it differs from the displayed name', async () => {
    const { BotRow } = (await ui('views/HomeView.tsx')) as { BotRow: ComponentType<{ b: Record<string, unknown>; now: Date }> }
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: 'gardener' }])
    const html = renderToStaticMarkup(createElement(BotRow, {
      b: { bot: 'helperbot', running: true, channels: [], displayName: 'Garden helper', username: 'gardener' },
      now: new Date('2026-12-09T12:00:00Z'),
    }))
    expect(html).toContain('class="botrow-name" title="helperbot">Garden helper<')
    expect(html).toMatch(/<a title="@gardener[^"]*" data-handle="gardener" class="botrow"/)
    expect(html).not.toContain('botrow-handle')

    registerNames([{ bot: 'helperbot', displayName: null, username: 'helperbot' }])
    const same = renderToStaticMarkup(createElement(BotRow, {
      b: { bot: 'helperbot', running: true, channels: [], username: 'helperbot' },
      now: new Date('2026-12-09T12:00:00Z'),
    }))
    expect(same).toContain('class="botrow-name">helperbot<')
    expect(same).not.toContain('data-handle=')
  })

  test('BotPageTitle shows no dot when the computer is not known', async () => {
    const { BotPageTitle } = (await ui('components/BotPageTitle.tsx')) as { BotPageTitle: ComponentType<{ bot: string; name: string; host: string | null }> }
    const html = renderToStaticMarkup(createElement(BotPageTitle, { bot: 'helperbot', name: 'helperbot', host: null }))
    expect(html).not.toContain('bot-host')
    expect(html).not.toContain('…')
  })

  test('BotPageTitle shows the display name and @host, and @username on hover only when it differs from the ID', async () => {
    const { BotPageTitle } = (await ui('components/BotPageTitle.tsx')) as {
      BotPageTitle: ComponentType<{ bot: string; name: string; host: string | null }>
    }
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: 'gardener' }])
    const renamed = renderToStaticMarkup(createElement(BotPageTitle, {
      bot: 'helperbot',
      name: 'helperbot',
      host: 'demo-host',
    }))
    expect(renamed).toContain('Garden helper')
    expect(renamed).toContain('data-handle="gardener"')
    expect(renamed).toMatch(/<h1 title="helperbot@demo-host"/)
    // The visible @handle is the agent's own (as in the sidebar row); the computer is `· host`, never `@host`.
    expect(renamed).toContain('data-testid="bot-handle">@gardener</span>')
    expect(renamed).toContain('data-testid="bot-host">· demo-host</span>')
    expect(renamed).not.toContain('>@demo-host<')

    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: null }])
    const defaulted = renderToStaticMarkup(createElement(BotPageTitle, {
      bot: 'helperbot',
      name: 'helperbot',
      host: 'demo-host',
    }))
    expect(defaulted).not.toContain('data-handle=')
    // No username: the handle is the agent's own ID, as in the sidebar row.
    expect(defaulted).toContain('data-testid="bot-handle">@helperbot</span>')
    expect(defaulted).not.toContain('>@demo-host<')
  })

  test('the page header and the sidebar row show the same @handle, with or without a Telegram username', async () => {
    const { BotPageTitle } = (await ui('components/BotPageTitle.tsx')) as { BotPageTitle: ComponentType<{ bot: string; name: string; host: string | null }> }
    const handleOf = (html: string, id: string) => html.match(new RegExp(`data-testid="${id}">@([^<]+)<`))?.[1]
    // Same handle source as BotItem in BotSidebar: the brief's username, else botUsername().
    const sidebarHandle = (b: { bot: string; username?: string | null }) => b.username || botUsername(b.bot, b.bot)
    for (const username of ['gardener', null]) {
      registerNames([{ bot: 'helperbot', displayName: 'Helper', username }, { bot: 'otherbot', displayName: 'Other', username: 'otherbot' }])
      const html = renderToStaticMarkup(createElement(BotPageTitle, { bot: 'helperbot', name: 'helperbot', host: 'otherbot' }))
      const side = sidebarHandle({ bot: 'helperbot', username })
      expect(side).toBe(username ?? 'helperbot')
      expect(handleOf(html, 'bot-handle')).toBe(username ? side : 'helperbot')
      // The computer's name is never shown as an @handle.
      expect(html).not.toContain('>@otherbot<')
    }
  })

  test('BotNameField shows @username next to the display name only when it differs from the ID', async () => {
    const { BotNameField } = (await ui('components/BotNameField.tsx')) as {
      BotNameField: ComponentType<{ bot: string }>
    }
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: 'gardener' }])
    expect(botUsername('helperbot')).toBe('gardener')
    const html = renderToStaticMarkup(createElement(BotNameField, { bot: 'helperbot' }))
    expect(html).toContain('value="Garden helper"')
    expect(html).toContain('data-testid="bot-display-name-handle">@gardener<')

    registerNames([{ bot: 'helperbot', displayName: 'Garden helper', username: null }])
    const same = renderToStaticMarkup(createElement(BotNameField, { bot: 'helperbot' }))
    expect(same).not.toContain('data-testid="bot-display-name-handle"')
  })
})
