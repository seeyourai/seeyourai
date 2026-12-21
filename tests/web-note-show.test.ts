// NOTE_PICKER=show in the real web channel server, over stdio (both ways it delivers: a channel
// notification, and typed into the session). The picker's model is a FAKE `claude` on a temporary PATH
// that answers when the test says so (a file appears); nothing is sent anywhere. Every wait is on what
// the server says, never on the clock: the server's own wait is set far longer than any test step
// (BOT_NOTE_SHOW_WAIT_MS), except in the one test of the time running out.
// The logic of the wait itself, with a stand-in clock, is tests/note-show.test.ts.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { showBlock, withBlock } from '../src/reminders/show.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

const BOT = 'helperbot'
const MSG = 'please cut the release the usual way'
const BLOCK = showBlock([{ slug: 'release-steps', description: 'How a release is cut and checked' }])
const LONG = '600000'

let root = ''
let home = ''
let botDir = ''
let bin = ''
const servers: ChannelServer[] = []

const note = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\nBody.\n`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'web-note-show-'))
  home = join(root, 'home')
  botDir = join(root, BOT)
  bin = join(root, 'bin')
  for (const d of [join(botDir, 'memory'), bin, join(home, 'channels', BOT, 'web', 'threads')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(botDir, 'memory', 'chat-style.md'), note('chat-style', 'How the owner likes replies: short'))
  writeFileSync(join(botDir, 'memory', 'release-steps.md'), note('release-steps', 'How a release is cut and checked'))
  // The fake picker: waits for $HOME/go (or $HOME/stop, which ends it with no answer), then picks note 2.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
cat > /dev/null
while [ ! -e "$HOME/go" ]; do [ -e "$HOME/stop" ] || [ ! -d "$HOME" ] && exit 1; sleep 0.02; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"","structured_output":{"notes":[2]},"usage":{"input_tokens":12,"output_tokens":7},"total_cost_usd":0.0001}'
`)
  chmodSync(join(bin, 'claude'), 0o755)
  // A stand-in for the harness's `internal inject`: writes down what it was given to type.
  writeFileSync(join(bin, 'inject'), '#!/bin/sh\ncat >> "$INJECT_OUT"\nprintf "\\n=====\\n" >> "$INJECT_OUT"\n')
  chmodSync(join(bin, 'inject'), 0o755)
})
afterEach(async () => {
  writeFileSync(join(home, 'stop'), '')
  for (const s of servers.splice(0)) await s.stop()
  rmSync(root, { recursive: true, force: true })
})

function start(env: Record<string, string> = {}): ChannelServer {
  const s = startChannelServer('channels/web/server.ts', {
    BOT_NAME: BOT, SEEYOURAI_HOME: home, BOT_DIR: botDir, HOME: home,
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    NOTE_PICKER: 'show', NOTE_PICKER_VIA: 'claude', BOT_NOTE_SHOW_WAIT_MS: LONG,
    INJECT_OUT: join(root, 'typed.txt'),
    ...env,
  })
  servers.push(s)
  return s
}
const threadPath = () => join(home, 'channels', BOT, 'web', 'threads', 'main.jsonl')
/** A message typed by the owner at this computer (signed in with a passkey). */
const say = (id: string, text: string, extra: Record<string, unknown> = {}) =>
  appendFileSync(threadPath(), JSON.stringify({ direction: 'in', text, id, ts: `2030-01-01T00:00:0${id.slice(-1)}Z`, via: 'this computer', auth: 'passkey', ...extra }) + '\n')
const go = () => writeFileSync(join(home, 'go'), '')
const typed = () => (existsSync(join(root, 'typed.txt')) ? readFileSync(join(root, 'typed.txt'), 'utf8').split('\n=====\n').filter(Boolean) : [])
const picks = () => {
  const p = join(botDir, '.watchdog', 'note-picker', 'picks.jsonl')
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
}

describe('NOTE_PICKER=show, delivered as a channel notification', () => {
  test('the owner\'s message goes with the picked notes after it; the thread file is untouched; a repeat is not shown', async () => {
    const s = start()
    await s.handshake()
    say('m1', MSG)
    const before = readFileSync(threadPath(), 'utf8')
    await s.logged('holding inbound id=m1 thread=main for its note pick')
    expect(s.delivered()).toEqual([])
    go()
    await s.until(() => s.delivered().length === 1, 'the message')
    const d = s.delivered()[0]
    expect(d.content).toBe(withBlock(MSG, BLOCK))
    expect(d.meta).toMatchObject({ id: 'm1', thread: 'main' })
    // What the owner sees is their own words: the thread file is as it was written.
    expect(readFileSync(threadPath(), 'utf8')).toBe(before)
    await s.until(() => picks().length === 1, 'the log line')
    expect(picks()[0]).toMatchObject({ id: 'm1', picked: ['release-steps'], shown: ['release-steps'] })
    // The same note again within 20 minutes: not shown again, so no block.
    say('m2', 'and once more the release please')
    await s.until(() => s.delivered().length === 2, 'the second message')
    expect(s.delivered()[1].content).toBe('and once more the release please')
    await s.until(() => picks().length === 2, 'the second log line')
    expect(picks()[1].shown).toBeUndefined()
  }, 30000)

  test('a second message waits behind the first, then goes right after it, unchanged and with no wait of its own', async () => {
    const s = start()
    await s.handshake()
    say('m1', MSG)
    await s.logged('holding inbound id=m1')
    say('m2', 'a second message meanwhile')
    // The reaction-free round trip: the server is alive and has still delivered nothing.
    await s.settled()
    expect(s.delivered()).toEqual([])
    go()
    await s.until(() => s.delivered().length === 2, 'both messages')
    expect(s.delivered().map(d => d.meta.id)).toEqual(['m1', 'm2'])
    expect(s.delivered()[0].content).toBe(withBlock(MSG, BLOCK))
    expect(s.delivered()[1].content).toBe('a second message meanwhile')
    expect(s.stderr()).not.toContain('holding inbound id=m2')
    await s.settled()
    expect(s.delivered().length).toBe(2)
  }, 30000)

  test('the time runs out: the message goes as it is; the pick that comes later is logged as late', async () => {
    const s = start({ BOT_NOTE_SHOW_WAIT_MS: '30' })
    await s.handshake()
    say('m1', MSG)
    await s.until(() => s.delivered().length === 1, 'the message')
    expect(s.delivered()[0].content).toBe(MSG)
    go()
    await s.logged('note pick for id=m1 written down (late)')
    expect(picks()[0]).toMatchObject({ id: 'm1', picked: ['release-steps'], late: true })
    expect(picks()[0].shown).toBeUndefined()
    expect(s.delivered().length).toBe(1)
  }, 30000)

  test('never held: a member\'s message, one spoken on a call, a reaction; and log mode never waits', async () => {
    const s = start()
    await s.handshake()
    say('m1', 'a message from a member here', { person_id: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', person: 'Demo', role: 'member' })
    say('m2', 'what time is it there\n\n(spoken on a call, transcribed locally; reply is read aloud)')
    await s.until(() => s.delivered().length === 2, 'both')
    expect(s.delivered().map(d => d.content)).toEqual(['a message from a member here', 'what time is it there\n\n(spoken on a call, transcribed locally; reply is read aloud)'])
    expect(s.stderr()).not.toContain('holding')
    const log = start({ NOTE_PICKER: 'log', SEEYOURAI_HOME: join(root, 'home2') })
    mkdirSync(join(root, 'home2', 'channels', BOT, 'web', 'threads'), { recursive: true })
    await log.handshake()
    appendFileSync(join(root, 'home2', 'channels', BOT, 'web', 'threads', 'main.jsonl'), JSON.stringify({ direction: 'in', text: MSG, id: 'm1', ts: '2030-01-01T00:00:01Z', via: 'this computer', auth: 'passkey' }) + '\n')
    await log.until(() => log.delivered().length === 1, 'the message in log mode')
    expect(log.delivered()[0].content).toBe(MSG)
    expect(log.stderr()).not.toContain('holding')
  }, 30000)

  test('a restart during the wait: the message is still unread on disk, so the next server delivers it, once', async () => {
    const s = start()
    await s.handshake()
    say('m1', MSG)
    await s.logged('holding inbound id=m1')
    await s.stop()
    expect(s.delivered()).toEqual([])
    // The cursor stopped before the held message: nothing of it was counted as read.
    const stateFile = join(home, 'channels', BOT, 'web', '.server-state.json')
    const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {}
    expect(state.cursors?.main?.off ?? 0).toBe(0)
    expect(JSON.stringify(state.recent ?? {})).not.toContain('m1')
    const t = start({ NOTE_PICKER: 'off' })
    await t.handshake()
    await t.until(() => t.delivered().length === 1, 'the message after the restart')
    expect(t.delivered()[0]).toMatchObject({ content: MSG, meta: { id: 'm1' } })
    // (Its pass saves the place before it logs "delivered": stopping only after that is a clean stop.)
    await t.logged('delivered inbound id=m1')
    await t.stop()
    // And never again after it went.
    const u = start({ NOTE_PICKER: 'off' })
    await u.handshake()
    say('m2', 'the next message after that')
    await u.until(() => u.delivered().length === 1, 'the next one')
    expect(u.delivered().map(d => d.meta.id)).toEqual(['m2'])
  }, 30000)
})

describe('NOTE_PICKER=show, typed into the session (inject)', () => {
  const inject = () => ({ BOT_CHANNEL_DELIVERY: 'inject', BOT_INJECT_CMD: join(bin, 'inject'), BOT_TMUX_SESSION: 'demo-session' })

  test('the notes are typed inside the same envelope, after the message; a second message follows, unchanged', async () => {
    const s = start(inject())
    await s.handshake()
    say('m1', MSG)
    await s.logged('holding id=m1 thread=main for its note pick')
    say('m2', 'a second message meanwhile')
    await s.settled()
    expect(typed()).toEqual([])
    go()
    await s.until(() => typed().length === 2, 'both typed')
    const [first, second] = typed()
    expect(first!.startsWith('<channel source="web" id="m1"')).toBe(true)
    expect(first!.endsWith(`>\n${withBlock(MSG, BLOCK)}\n</channel>`)).toBe(true)
    expect(second!.startsWith('<channel source="web" id="m2"')).toBe(true)
    expect(second!.endsWith('>\na second message meanwhile\n</channel>')).toBe(true)
    expect(s.stderr()).not.toContain('holding id=m2')
    expect(s.sent().some(m => m.method === 'notifications/claude/channel')).toBe(false)
  }, 30000)

  test('a restart during the wait: typed once, by the next server', async () => {
    const s = start(inject())
    await s.handshake()
    say('m1', MSG)
    await s.logged('holding id=m1')
    await s.stop()
    expect(typed()).toEqual([])
    const t = start({ ...inject(), NOTE_PICKER: 'off' })
    await t.handshake()
    await t.until(() => typed().length === 1, 'typed after the restart')
    expect(typed()[0]).toContain(`\n${MSG}\n</channel>`)
    say('m2', 'the next message after that')
    await t.until(() => typed().length === 2, 'the next one')
    expect(typed()[1]).toContain('id="m2"')
    await t.logged('typed id=m2')
    await t.stop()
    // A third start types only what is new: each message once, in order.
    const u = start({ ...inject(), NOTE_PICKER: 'off' })
    await u.handshake()
    say('m3', 'and a third one after that')
    await u.until(() => typed().length === 3, 'the third one')
    expect(typed().map(x => /id="(m\d)"/.exec(x)?.[1])).toEqual(['m1', 'm2', 'm3'])
  }, 30000)
})
