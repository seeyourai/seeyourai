// The Unread view (views/UnreadView.tsx) on four made-up agents (stages/unread.ts): what each said that
// this device has not seen, newest first, with a short preview; then the same page after "Mark all read".
// Phone first; the chat-seen marks are set here, at the start of the example day.

import { shot, type Scene } from '../scene-kit.ts'

const storage = { 'sya:chat-seen': JSON.stringify(Object.fromEntries(['helperbot', 'researchbot', 'gardenbot', 'tripbot'].map(b => [b, '2026-12-02T08:00:00.000Z']))) }
const base = { motion: 'reduce', clock: 'fixed', path: '/unread', storage } as const
const listed = `document.querySelectorAll('[data-testid="unread-row"]').length === 5 && !!document.querySelector('[data-testid="unread-count"]')`

export const scenes: Scene[] = [
  shot('unread-phone', 'The Unread view on a phone: Unread with a count and Mark all read, then each unread message newest first, with the agent, how long ago, and a short preview (text, a picture, a question, a file)', 'unread', {
    ...base, size: [390, 844], ready: listed,
  }),
  shot('unread-empty-phone', 'The Unread view with nothing unread, after Mark all read: "All caught up" (phone)', 'unread', {
    ...base, size: [390, 844], ready: listed,
    act: `document.querySelector('[data-testid="unread-mark-all"]').click()`,
    then: `!!document.querySelector('[data-testid="unread-empty"]')`,
  }),
]
