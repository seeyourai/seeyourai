// Pasting or dropping a picture into a chat box: every composer shares ChatThread's, and a thread that cannot take files says so.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = (p: string) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8')

describe('composer paste and drop wiring', () => {
  const thread = src('components/ChatThread.tsx')
  test('both the text box and the one-line input take a paste', () => {
    expect(thread.match(/onPaste=\{onPaste\}/g)?.length).toBe(2)
  })
  test('a paste or drop that cannot attach says why instead of doing nothing', () => {
    expect(thread).toContain('setErr(why)')
    expect(thread).toContain('d.setErr(d.noFiles)')
    expect(thread).toContain('const dropsOn = attach || !!noFiles')
  })
  test('the clone chat takes pictures and files while it runs', () => {
    expect(src('components/CloneChat.tsx')).toContain("attach={composerState !== 'ended'}")
  })
  test('the agent chat, the phone messenger and the talk page attach files', () => {
    expect(src('components/BotTabs.tsx')).toMatch(/\n\s+attach\n/)
    expect(src('views/MessengerView.tsx')).toMatch(/\n\s+attach\n/)
    expect(src('views/TalkView.tsx')).toContain("attach={sdk.can('attach')}")
  })
})
