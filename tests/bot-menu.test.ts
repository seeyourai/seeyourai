// The menu on a bot's row in the sidebar (ui/bot-menu.ts): only actions the dashboard already has, and a bot on
// another computer gets only Open and Copy.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { botMenuItems, restartQuestion } from '../src/ui/bot-menu.ts'

const mine = { remote: false, running: true, lead: false, canMove: false }

describe('botMenuItems', () => {
  test('a running bot of this computer: open, copy, Start a clone, its tabs, notifications, Put to sleep, restart', () => {
    expect(botMenuItems(mine)).toEqual([
      ['open-new-tab', 'copy-name'],
      ['start-clone', 'board', 'memory', 'settings'],
      ['notify', 'sleep', 'restart', 'disable'],
    ])
  })
  test('making or stopping the lead is not in the menu (it is an owner action in Settings)', () => {
    for (const lead of [false, true]) expect(botMenuItems({ ...mine, lead }).flat()).not.toContain('make-lead' as never)
  })
  test('a stopped bot has no Restart (Settings starts it); Move to group only once there are groups', () => {
    expect(botMenuItems({ ...mine, running: false })[2]).toEqual(['notify', 'disable'])
    expect(botMenuItems({ ...mine, canMove: true })[2]).toEqual(['notify', 'move', 'sleep', 'restart', 'disable'])
  })
  test('a disabled bot is offered Enable, not Sleep, Restart or Disable', () => {
    expect(botMenuItems({ ...mine, running: false, disabled: true })[2]).toEqual(['notify', 'enable'])
  })
  test('a bot on another computer: Open in new tab and Copy name only', () => {
    expect(botMenuItems({ ...mine, remote: true, canMove: true })).toEqual([['open-new-tab', 'copy-name']])
  })
  test('Restart asks first, in the words of the Restart button in Settings', () => {
    expect(restartQuestion('helperbot')).toBe('Restart helperbot? What it is doing is interrupted.')
  })
})

import { sleepReasonShort } from '../src/ui/bot-menu.ts'
import { sleepRefusal } from '../src/session/sleep-rules.ts'

test('a refused sleep says why in a few words (a phone shows no hover title)', () => {
  expect(sleepReasonShort(sleepRefusal('claude --channels plugin:telegram@claude-plugins-official')!)).toBe('Off with the Telegram plugin: use the built-in channel')
  expect(sleepReasonShort(sleepRefusal('codex', 'codex')!)).toBe('Only Claude Code agents can sleep')
  expect(sleepReasonShort('x'.repeat(80)).length).toBeLessThanOrEqual(60)
})

import { cancelJobQuestion, cloneMenuItems, jobLogsCommand, jobMenuItems } from '../src/ui/row-menu.ts'

describe('the menu on a clone row', () => {
  test('the owner: open, copy, its card, Terminal, the computer, Rename, and End clone last', () => {
    expect(cloneMenuItems({ isOwner: true, hasCard: true })).toEqual([
      ['open', 'open-new-tab', 'copy-id'],
      ['card', 'terminal', 'computer'],
      ['rename'],
      ['end'],
    ])
  })
  test('a member has no Terminal, no Rename and no End clone', () => {
    const all = cloneMenuItems({ isOwner: false, hasCard: true }).flat()
    expect(all).toEqual(['open', 'open-new-tab', 'copy-id', 'card', 'computer'])
  })
  test('a clone with no card has no Open its card', () => {
    expect(cloneMenuItems({ isOwner: true, hasCard: false }).flat()).not.toContain('card')
  })
})

describe('the menu on a job row', () => {
  test('the owner: open, copy the id and the logs command, its card, the computer, Cancel job last', () => {
    expect(jobMenuItems({ isOwner: true, hasCard: true })).toEqual([
      ['open', 'copy-id', 'copy-logs'],
      ['card', 'computer'],
      ['cancel'],
    ])
  })
  test('a member has no Cancel job; a job with no card has no Open its card', () => {
    expect(jobMenuItems({ isOwner: false, hasCard: false }).flat()).toEqual(['open', 'copy-id', 'copy-logs', 'computer'])
  })
  test('a job has no page of its own, so no Open in new tab; the clone and the job menus differ', () => {
    expect(jobMenuItems({ isOwner: true, hasCard: true }).flat()).not.toContain('open-new-tab' as never)
    expect(jobLogsCommand('j-demo1234')).toBe('seeyourai job logs j-demo1234')
    expect(cancelJobQuestion('demo-mac')).toContain('stops working')
    expect(cancelJobQuestion('cloud.main')).toContain('Only claude.ai can really stop it')
  })
  test('where a job is cancelled, the way out does not say Cancel too', () => {
    for (const f of ['JobPage.tsx', 'RowMenu.tsx']) expect(readFileSync(join(import.meta.dir, '..', 'src', 'ui', 'components', f), 'utf8')).toContain('yesLabel="Cancel job" noLabel="Keep it"')
  })
})
