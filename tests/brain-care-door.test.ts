// The front door of brain care (src/brain-care/index.ts), on a made-up agent in a temp folder.

import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isBrainChangePath, LEARN_RE, learnFromChat, learningFeed } from '../src/brain-care/index.ts'
import { memoryInboxDir } from '../src/brain-care/inbox.ts'
import { mkdtempSync } from './tmp.ts'

function agent() {
  const home = mkdtempSync('/tmp/brain-care-door-')
  const botDir = join(home, 'agents', 'helperbot')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  mkdirSync(join(home, 'bots'))
  writeFileSync(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=claude\n`)
  return { home, botDir }
}

test('only a message that starts with /learn is one', () => {
  expect(['/learn water in the morning', '/learn', 'please /learn this', '/learning'].map(t => LEARN_RE.test(t))).toEqual([true, true, false, false])
})

test('a rule taught in chat is answered, and shows in what the agent learned', async () => {
  const { home } = agent()
  expect(await learningFeed(home, 'helperbot')).toEqual([])
  const answer = await learnFromChat(home, 'helperbot', '/learn Water the plants in the morning')
  expect(JSON.stringify(answer)).toContain('Water the plants in the morning')
  expect(JSON.stringify(await learningFeed(home, 'helperbot'))).toContain('Water the plants in the morning')
})

test('the change queue has its own addresses, and Claude Code\'s own notes a folder outside the brain', () => {
  const { home, botDir } = agent()
  expect(['/api/brain-changes', '/api/brain-changes/c-1/accept', '/api/brain-changes-x', '/api/brain'].map(isBrainChangePath)).toEqual([true, true, false, false])
  expect(memoryInboxDir(home, 'helperbot').startsWith(botDir)).toBe(false)
})
