// Two schedules of one agent due in the same minute: typed one after the other, never into the same input box. Run end to end
// against a stand-in `tmux` on PATH that remembers what its box holds: a paste fills it, an Enter empties it.

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runSchedule } from '../src/commands/run-schedule.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'
import { mkdtempSync } from './tmp'

let bin = ''
const savedPath = process.env.PATH
const RULE = `\x1b[38;5;244m${'─'.repeat(72)}\x1b[39m`
const HOLDING = ['⏺ Done.', '', RULE, '❯ [Pasted text #1 +12 lines]', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)', ''].join('\n')

beforeAll(() => {
  bin = mkdtempSync('/tmp/same-minute-bin-')
  writeFileSync(join(bin, 'idle'), CLAUDE_CODE_SCREENS.idle)
  writeFileSync(join(bin, 'holding'), HOLDING)
  writeFileSync(join(bin, 'calls'), '')
  // The look is slow, as on a busy computer, so two runs at once both see the empty box.
  writeFileSync(join(bin, 'tmux'), `#!/bin/sh
cd "${bin}"
case "$1" in
  list-sessions) echo '1 helperbot' ;;
  capture-pane) if [ -f box ]; then cat holding; else cat idle; fi; sleep 0.1 ;;
  load-buffer) cat > "$3" ;;
  paste-buffer) echo paste >> calls; cat "$5" >> box ;;
  send-keys) echo enter >> calls; if [ -f stuck ]; then exit 0; fi; if [ -f box ]; then cat box >> got; echo '<<sent>>' >> got; rm box; fi ;;
esac
exit 0
`)
  chmodSync(join(bin, 'tmux'), 0o755)
  process.env.PATH = `${bin}:${savedPath}`
})
afterAll(() => {
  process.env.PATH = savedPath
})

function agent() {
  const home = mkdtempSync('/tmp/same-minute-home-')
  const botDir = join(home, 'helperbot')
  const schedulesDir = join(botDir, 'schedules')
  mkdirSync(join(botDir, '.watchdog'), { recursive: true })
  mkdirSync(schedulesDir, { recursive: true })
  for (const n of ['garden', 'reading']) writeFileSync(join(schedulesDir, `${n}.md`), `---\ncron: "0 9 * * *"\n---\nThe ${n} job.\n`)
  return {
    botName: 'helperbot', botDir, stateDir: join(botDir, '.watchdog'), schedulesDir, seeyouraiHome: home, tmuxSession: 'helperbot', branch: 'main',
    raw: {}, childEnv: {}, botCmd: 'claude',
  } as never as Parameters<typeof runSchedule>[0]
}

test('two due at once: each is pasted and submitted on its own', async () => {
  const ctx = agent()
  await Promise.all(['garden', 'reading'].map(n => runSchedule(ctx, n, async () => {})))
  expect(readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n')).toEqual(['paste', 'enter', 'paste', 'enter'])
  const got = readFileSync(join(bin, 'got'), 'utf8').split('<<sent>>').filter(t => t.trim())
  expect(got.map(t => [t.includes('The garden job.'), t.includes('The reading job.')]).sort()).toEqual([[false, true], [true, false]])
}, 20_000)

test('typed but not submitted: the log says it has not run', async () => {
  writeFileSync(join(bin, 'stuck'), '')
  const logs: string[] = []
  await runSchedule(agent(), 'garden', async m => { logs.push(m) })
  expect(logs.some(l => l.includes('has NOT run'))).toBe(true)
}, 20_000)
