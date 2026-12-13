// The menu on a bot's row in the sidebar (ui/bot-menu.ts): only actions the dashboard already has, and a bot on
// another computer gets only Open and Copy.

import { describe, expect, test } from 'bun:test'
import { botMenuItems, restartQuestion } from '../src/ui/bot-menu.ts'

const mine = { remote: false, running: true, lead: false, canMove: false }

describe('botMenuItems', () => {
  test('a running bot of this computer: open, copy, Start a clone, its tabs, notifications, Put to sleep, restart', () => {
    expect(botMenuItems(mine)).toEqual([
      ['open-new-tab', 'copy-name'],
      ['start-clone', 'board', 'memory', 'settings'],
      ['notify', 'sleep', 'restart'],
    ])
  })
  test('making or stopping the lead is not in the menu (it is an owner action in Settings)', () => {
    for (const lead of [false, true]) expect(botMenuItems({ ...mine, lead }).flat()).not.toContain('make-lead' as never)
  })
  test('a stopped bot has no Restart (Settings starts it); Move to group only once there are groups', () => {
    expect(botMenuItems({ ...mine, running: false })[2]).toEqual(['notify'])
    expect(botMenuItems({ ...mine, canMove: true })[2]).toEqual(['notify', 'move', 'sleep', 'restart'])
  })
  test('a bot on another computer: Open in new tab and Copy name only', () => {
    expect(botMenuItems({ ...mine, remote: true, canMove: true })).toEqual([['open-new-tab', 'copy-name']])
  })
  test('Restart asks first, in the words of the Restart button in Settings', () => {
    expect(restartQuestion('helperbot')).toBe('Restart helperbot? What it is doing is interrupted.')
  })
})

import { sleepReasonShort } from '../src/ui/bot-menu.ts'
import { sleepRefusal } from '../src/lib/bot/sleep-rules.ts'

test('a refused sleep says why in a few words (a phone shows no hover title)', () => {
  expect(sleepReasonShort(sleepRefusal('claude --channels plugin:telegram@claude-plugins-official')!)).toBe('Off with the Telegram plugin: use the built-in channel')
  expect(sleepReasonShort(sleepRefusal('claude --remote-control')!)).toBe('Off while Remote Control is on')
  expect(sleepReasonShort(sleepRefusal('codex', 'codex')!)).toBe('Only Claude Code agents can sleep')
  expect(sleepReasonShort('x'.repeat(80)).length).toBeLessThanOrEqual(60)
})
