import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathLeaks } from '../examples/demo/kit/check.ts'
import { stageHomePaths } from '../tools/media/lib/stage.ts'

const bad = [
  'tmux -S /private/tmp/seeyourai-media/terminal-attach/tmux/default attach',
  'tmux -S /PRIVATE/TMP/x attach', 'open /tmp/foo', 'at /var/folders/ab/cd/T/x', 'in /Users/someone/work', 'in /home/someone/work',
  'cd ~/projects/thing', 'see ~/.config/x',
]
for (const t of bad) test(`fails: ${t}`, () => expect(pathLeaks(t).length).toBeGreaterThan(0))

test("fails on this run's own folder, however it is written", () => {
  expect(pathLeaks('socket at /Work/Out/stage/tmux', ['/work/out']).length).toBe(1)
})

test('the invented demo paths pass', () => {
  expect(pathLeaks('cd /home/demo/projects && ls ~/demo/notes and ~/demo; a/b ~ alone; ./~x', ['/work/out'])).toEqual([])
})

test('leaks() lets the invented home through and flags a real one', async () => {
  const { leaks } = await import('../examples/demo/kit/check.ts')
  expect(leaks('cd /home/demo/x', [])).toEqual([])
  expect(leaks('cd /home/someone/x', [])).toEqual(['home path /home/someone'])
})

test('seeyourai\'s own install folder under ~ may show; other home paths may not', () => {
  expect(pathLeaks('saved in ~/.seeyourai/channels/helperbot/telegram/access.json', [])).toEqual([])
  expect(pathLeaks('see ~/.seeyourai', [])).toEqual([])
  expect(pathLeaks('see ~/.seeyourai-old/x', [])).toEqual(['home path ~/.seeyourai-old/x'])
  expect(pathLeaks('see ~/Development/x', [])).toEqual(['home path ~/Development/x'])
  expect(pathLeaks('Write ~/Library/LaunchAgents/ai.seeyour.bot.helperbot.plist', [])).toEqual([])
  expect(pathLeaks('Write ~/.config/systemd/user/seeyourai-helperbot.service', [])).toEqual([])
  expect(pathLeaks('see ~/Library/LaunchAgents/com.other.plist', [])).toEqual(['home path ~/Library/LaunchAgents/com.other.plist'])
  expect(pathLeaks('Started from the installed program at ~/bin/seeyourai', [])).toEqual([])
  expect(pathLeaks('see ~/bin/other', [])).toEqual(['home path ~/bin/other'])
})

test('only the active stage can vouch for its home-relative fixture paths', () => {
  const run = mkdtempSync(join(tmpdir(), 'media-paths-'))
  try {
    const root = join(run, 'stage')
    const home = join(root, 'home')
    const folder = join(home, 'bots', 'helperbot')
    const outside = join(run, 'outside')
    mkdirSync(folder, { recursive: true })
    mkdirSync(outside)
    symlinkSync(outside, join(home, 'linked'))
    const own = [run]
    const stage = stageHomePaths(root, home)
    expect(pathLeaks('<input value="~/bots/helperbot">\nFolder ~/bots/helperbot', own, stage)).toEqual([])
    expect(pathLeaks('~/bots/helperbot', own)).toEqual(['home path ~/bots/helperbot'])
    expect(pathLeaks('~/bots/helperbot', own, stageHomePaths(run, outside))).toEqual(['home path ~/bots/helperbot'])
    expect(pathLeaks('~/bots/helperbot-private ~/bots/helperbot/private ~/bots/../linked ~/linked', own, stage)).toEqual([
      'home path ~/bots/helperbot-private', 'home path ~/bots/helperbot/private', 'home path ~/bots/../linked', 'home path ~/linked',
    ])
    expect(pathLeaks('/Users/someone/bots/helperbot /home/someone/bots/helperbot', own, stage)).toEqual([
      'home path /Users/someone', 'home path /home/someone',
    ])
    expect(pathLeaks(folder, own, stage)).toContain(`this run's folder ${run}`)
  } finally {
    rmSync(run, { recursive: true, force: true })
  }
})
