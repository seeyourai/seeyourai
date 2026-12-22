// The front door of reminders (src/reminders/index.ts), on real files in a temp folder and a made-up model server.

import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { remindersFor } from '../src/reminders/index.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdtempSync } from './tmp.ts'

let server: ReturnType<typeof Bun.serve>
let asked = 0
// Only the tests that ask the made-up model need it.
const listening = needs('listen')
listening.beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { asked++; return Response.json({ message: { content: JSON.stringify({ notes: [1] }) }, prompt_eval_count: 10, eval_count: 2 }) } })
})
listening.afterAll(() => { server.stop(true) })

const META = { thread: 'main', id: 'm1', role: 'owner' }
const TEXT = 'When should the tomatoes go outside this year?'
function agent() {
  const botDir = mkdtempSync('/tmp/reminders-door-')
  mkdirSync(join(botDir, 'memory'))
  writeFileSync(join(botDir, 'memory', 'frost.md'), '---\nname: frost\ndescription: last frost here is mid May\n---\nbody\n')
  const said: string[] = []
  const env = (mode?: string) => ({ ...(mode ? { NOTE_PICKER: mode } : {}), NOTE_PICKER_VIA: 'ollama', NOTE_PICKER_OLLAMA_URL: `http://127.0.0.1:${server?.port ?? 1}`, NOTE_PICKER_OLLAMA_MODEL: 'demo' })
  const deps = { botDir, threadTail: () => `${JSON.stringify({ id: 'm1', direction: 'in', text: TEXT })}\n`, say: (s: string) => { said.push(s) } }
  return { botDir, said, open: (mode?: string) => remindersFor(env(mode), deps), log: join(botDir, '.watchdog', 'note-picker', 'picks.jsonl') }
}
async function until(ok: () => boolean) { for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(20) }

test('off, not set, or a word it does not know: there is nothing to hold or ask', () => {
  const a = agent()
  expect([a.open(), a.open('off'), a.open('loud')]).toEqual([null, null, null])
  expect(a.said.join(' ')).toContain('NOTE_PICKER')
})

listening.test('show: the message waits, then goes with its notes; one spoken on a call never waits', async () => {
  const a = agent()
  const r = a.open('show')!
  let woken = 0
  const holder = r.holder(() => { woken++ })!
  expect(r.mayWait(META, TEXT)).toBe(true)
  expect(r.mayWait(META, `${TEXT}\n\n(spoken on a call)`)).toBe(false)
  expect(holder.take('k', 'main', TEXT, META, true)).toBe(null)
  await until(() => woken > 0)
  expect([woken, asked > 0]).toEqual([1, true])
  const out = holder.take('k', 'main', TEXT, META, true)!
  expect(out.text.startsWith(TEXT)).toBe(true)
  expect(out.text).toContain('last frost here is mid May')
})

listening.test('log: nothing is held; what would fit is written down after the delivery, without the message', async () => {
  const a = agent()
  const r = a.open('log')!
  expect([r.mode, r.holder(() => {}), r.mayWait(META, TEXT)]).toEqual(['log', null, false])
  r.note(META)
  await until(() => existsSync(a.log))
  expect(JSON.parse(readFileSync(a.log, 'utf8'))).toMatchObject({ id: 'm1', picked: ['frost'] })
  expect(readFileSync(a.log, 'utf8')).not.toContain('tomatoes')
})
