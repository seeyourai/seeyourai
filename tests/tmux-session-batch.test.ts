// "Is it running, since when?" asked for every agent at once (lib/system/tmux.ts hasSession, sessionCreated): the
// questions asked together share one `tmux list-sessions`, started after the last of them; one asked alone is asked
// as before. Against a stand-in `tmux` on PATH that writes down every command: no real tmux.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hasSession, sessionCreated } from '../src/lib/system/tmux.ts'
import { mkdtemp } from './tmp.ts'

let dir = ''
const was = process.env.PATH
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'syai-tmuxbatch-'))
  await writeFile(join(dir, 'tmux'), `#!/bin/sh
echo "$1" >> "${dir}/log"
case "$1" in
  list-sessions) printf '1700000000 helperbot\\n1700000600 notesbot\\n' ;;
  has-session) [ "$3" = "=helperbot" ] || [ "$3" = "=notesbot" ] ;;
  display-message) [ "$4" = "=helperbot:" ] && echo 1700000000 || exit 1 ;;
  *) exit 1 ;;
esac
`)
  await chmod(join(dir, 'tmux'), 0o755)
  process.env.PATH = `${dir}:${was}`
})
afterEach(async () => {
  process.env.PATH = was
  await rm(dir, { recursive: true, force: true })
})
const log = async () => (await readFile(join(dir, 'log'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)

describe('asking about sessions', () => {
  test('asked together: one list-sessions answers every one, as has-session and display-message would', async () => {
    const got = await Promise.all([hasSession('helperbot'), hasSession('notesbot'), hasSession('docsbot'), hasSession('helper'), sessionCreated('notesbot'), sessionCreated('docsbot')])
    expect(got).toEqual([true, true, false, false, new Date(1700000600 * 1000).toISOString(), null])
    expect(await log()).toEqual(['list-sessions'])
  })
  test('asked alone: the same command as before', async () => {
    expect(await hasSession('helperbot')).toBe(true)
    expect(await hasSession('docsbot')).toBe(false)
    expect(await sessionCreated('helperbot')).toBe(new Date(1700000000 * 1000).toISOString())
    expect(await log()).toEqual(['has-session', 'has-session', 'display-message'])
  })
  test('no tmux server: nothing is running', async () => {
    await writeFile(join(dir, 'tmux'), '#!/bin/sh\necho "no server running" >&2\nexit 1\n')
    expect(await Promise.all([hasSession('helperbot'), hasSession('notesbot'), sessionCreated('helperbot')])).toEqual([false, false, null])
  })
})
