// The menu on a bot's row in the sidebar (ui/bot-menu.ts): only actions the dashboard already has, and a bot on
// another computer gets only Open and Copy.

import { describe, expect, test } from 'bun:test'
import { botMenuItems, restartQuestion } from '../src/ui/bot-menu.ts'

const mine = { remote: false, running: true, lead: false, canMove: false }

describe('botMenuItems', () => {
  test('a running bot of this computer: lead, open, copy, its tabs, notifications, restart', () => {
    expect(botMenuItems(mine)).toEqual([
      ['make-lead', 'open-new-tab', 'copy-name'],
      ['board', 'memory', 'settings'],
      ['notify', 'restart'],
    ])
  })
  test('the lead bot offers to stop being the lead instead', () => {
    expect(botMenuItems({ ...mine, lead: true })[0]![0]).toBe('stop-lead')
  })
  test('a stopped bot has no Restart (Settings starts it); Move to group only once there are groups', () => {
    expect(botMenuItems({ ...mine, running: false })[2]).toEqual(['notify'])
    expect(botMenuItems({ ...mine, canMove: true })[2]).toEqual(['notify', 'move', 'restart'])
  })
  test('a bot on another computer: Open in new tab and Copy name only', () => {
    expect(botMenuItems({ ...mine, remote: true, canMove: true })).toEqual([['open-new-tab', 'copy-name']])
  })
  test('Restart asks first, in the words of the Restart button in Settings', () => {
    expect(restartQuestion('helperbot')).toBe('Restart helperbot? What it is doing is interrupted.')
  })
})
