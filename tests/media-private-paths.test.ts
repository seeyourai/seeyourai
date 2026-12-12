import { expect, test } from 'bun:test'
import { pathLeaks } from '../examples/demo/kit/check.ts'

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
})
