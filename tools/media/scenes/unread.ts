// The Recent view (views/UnreadView.tsx, route /unread) on four made-up agents (stages/unread.ts): what each said that
// this device has not seen (marked) and what it has (quieter), newest first; then the page after "Mark all read" (everything stays, read).
// Phone first; the chat-seen marks are set here, at the start of the example day.

import { shot, type Scene } from '../scene-kit.ts'

const storage = { 'sya:chat-seen': JSON.stringify(Object.fromEntries(['helperbot', 'researchbot', 'gardenbot', 'tripbot'].map(b => [b, '2026-12-02T08:00:00.000Z']))) }
const base = { motion: 'reduce', clock: 'fixed', path: '/unread', storage } as const
const listed = `document.querySelectorAll('[data-testid="unread-row"]').length >= 5 && !!document.querySelector('[data-testid="unread-count"]')`

export const scenes: Scene[] = [
  shot('unread-phone', 'The Recent view on a phone: Recent with an unread count, Mark all read and the Unread only switch, then each unread message newest first, with the agent, how long ago, and a short preview (text, a picture, a question, a file)', 'unread', {
    ...base, size: [390, 844], ready: listed,
  }),
  shot('unread-empty-phone', 'The Recent view after Mark all read: the messages stay listed, shown as read, with no count (phone)', 'unread', {
    ...base, size: [390, 844], ready: listed,
    act: `document.querySelector('[data-testid="unread-mark-all"]').click()`,
    then: `!document.querySelector('[data-testid="unread-count"]') && document.querySelectorAll('[data-testid="unread-row"]').length >= 5`,
  }),
]
