// The note picker (reminders/picker.ts), log-only part. No network, no model: fetch is a stand-in.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CALL_LIMIT_MS, LOG_NAME, MAX_PICKS, costOf, costUnknown, eligible, noteList, numberNotes, parseSettings, pickerDir, pruneLog, readAnswer,
  readMonthUsd, readNotes, readPickLog, runPick, summarize, systemText, userText, buildRequest, type PickLine, type RunDeps,
} from '../src/reminders/picker.ts'
import { formatSummary } from '../src/reminders/cli.ts'
import { whyLeftOut } from '../src/brain/note-rules.ts'

const SECRET = 'sk-ant-test-0123456789-not-a-real-key'
const MSG = 'please remember how we release the framework'
let root = ''
let botDir = ''

const note = (name: string, description: string, extra = ''): string => `---\nname: ${name}\ndescription: ${description}\n${extra}metadata:\n  type: project\n---\nBody of ${name}.\n`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'note-picker-'))
  botDir = join(root, 'helperbot')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  const m = (f: string, t: string) => writeFileSync(join(botDir, 'memory', f), t)
  m('release-steps.md', note('release-steps', 'How a release is cut and checked'))
  m('chat-style.md', note('chat-style', 'How the owner likes replies: short'))
  m('old-plan.md', note('old-plan', 'An old plan', 'superseded_by: release-steps\n'))
  m('secret-note.md', note('secret-note', 'Hidden', 'private: true\n'))
  m('restart-handoff-1.md', note('restart-handoff-1', 'Where I was'))
  m('handoff-note.md', note('handoff-note', 'Where I was'))
  m('index-ops.md', '- [release-steps](release-steps.md)\n')
  m('MEMORY.md', '- [chat-style](chat-style.md)\n')
  m('history-index.md', 'closed notes')
  m('photo.png', 'not a note')
  writeFileSync(join(root, 'key'), SECRET + '\n', { mode: 0o600 })
  chmodSync(join(root, 'key'), 0o600)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const owner = { id: 'm1', thread: 'main', role: 'owner' }
const thread = (id = 'm1', text = MSG): string => [
  JSON.stringify({ direction: 'in', text: 'earlier question', id: 'm0', ts: '2026-01-01T00:00:00Z' }),
  JSON.stringify({ direction: 'out', text: 'earlier answer', id: 'a0', ts: '2026-01-01T00:00:01Z' }),
  JSON.stringify({ direction: 'in', text, id, ts: '2026-01-01T00:00:02Z' }),
].join('\n')

function answer(notes: unknown[], usage: Record<string, number> = { input_tokens: 100, output_tokens: 10 }) {
  return { ok: true, status: 200, json: async () => ({ content: [{ type: 'tool_use', name: 'pick_notes', input: { notes } }], usage }) }
}

interface Harness { deps: RunDeps; calls: { url: string; headers: Record<string, string>; body: string }[]; warns: string[] }
function harness(over: Partial<RunDeps> = {}, env: Record<string, string> = {}, reply: () => Promise<any> = async () => answer([1])): Harness {
  const calls: Harness['calls'] = []
  const warns: string[] = []
  const deps: RunDeps = {
    botDir,
    settings: parseSettings({ NOTE_PICKER: 'log', NOTE_PICKER_KEY_FILE: join(root, 'key'), ...env }),
    fetch: async (url, init) => { calls.push({ url, headers: init.headers, body: init.body }); return reply() },
    now: () => Date.parse('2026-03-10T12:00:00Z'),
    threadTail: () => thread(),
    session: new Set(),
    warn: w => warns.push(w),
    ...over,
  }
  return { deps, calls, warns }
}

describe('settings', () => {
  test('off by default; any other value is off with a plain warning', () => {
    expect(parseSettings({}).mode).toBe('off')
    expect(parseSettings({ NOTE_PICKER: 'off' }).warnings).toEqual([])
    expect(parseSettings({ NOTE_PICKER: 'log' }).mode).toBe('log')
    const s = parseSettings({ NOTE_PICKER: 'yes' })
    expect(s.mode).toBe('off')
    expect(s.warnings[0]).toContain('stays off')
  })
  test('defaults', () => {
    const s = parseSettings({})
    expect(s.model).toBe('claude-haiku-5-5')
    expect(s.monthlyUsd).toBe(2)
    expect(parseSettings({ NOTE_PICKER_MONTHLY_USD: 'lots' }).monthlyUsd).toBe(2)
    expect(parseSettings({ NOTE_PICKER_MONTHLY_USD: '5' }).monthlyUsd).toBe(5)
  })
})

describe('the note list', () => {
  test('leaves out indexes, handoffs, private, replaced and non-notes; fixed order', () => {
    const list = readNotes(join(botDir, 'memory'))
    expect(list.map(n => n.slug)).toEqual(['chat-style', 'release-steps'])
    expect(list[0]!.name).toBe('chat-style')
  })
  test('a private mark in any spelling, or frontmatter not closed in the head, keeps a note out; index names ignore case', () => {
    const marked = ['Private: true\n', 'private : true # family\n', '"private": on\n', 'metadata: {type: user, private: true}\n']
    const files = marked.map((m, i) => ({ file: `p${i}.md`, head: note(`p${i}`, 'x', m) }))
    files.push({ file: 'open.md', head: `---\nname: open\ndescription: ${'x'.repeat(9000)}`.slice(0, 8192) })
    files.push({ file: 'bom.md', head: `\uFEFF${note('bom', 'x', 'private: true\n')}` })
    files.push({ file: 'off.md', head: note('off', 'kept', 'private: false\n') })
    files.push({ file: 'body.md', head: note('body', 'kept', '').replace('Body of body.', 'Write private: true to keep it home.') })
    for (const f of ['memory.md', 'Memory.md', 'INDEX-tools.md', 'History-Index.md']) files.push({ file: f, head: note(f, 'an index') })
    expect(noteList(files).map(n => n.slug)).toEqual(['body', 'off'])
    expect(whyLeftOut('open.md', files.find(f => f.file === 'open.md')!.head)).toBe('private')
    expect(whyLeftOut('Memory.md', note('m', 'x'))).toBe('an index')
    expect(whyLeftOut('history-INDEX.md', note('m', 'x'))).toBe('an index')
  })
  test('descriptions are cut at 220 characters and put on one line', () => {
    const [n] = noteList([{ file: 'long.md', head: note('long', 'x'.repeat(500)) }])
    expect(n!.description.length).toBe(220)
  })
  test('numbers stay put within a day; a changed note goes to the end; a new day starts over', () => {
    const a = noteList([{ file: 'a.md', head: note('a', 'one') }, { file: 'b.md', head: note('b', 'two') }, { file: 'c.md', head: note('c', 'three') }])
    const day1 = numberNotes(null, a, '2026-03-10')
    expect(day1.entries.map(e => [e.n, e.slug])).toEqual([[1, 'a'], [2, 'b'], [3, 'c']])
    const edited = noteList([{ file: 'a.md', head: note('a', 'one, changed') }, { file: 'b.md', head: note('b', 'two') }, { file: 'c.md', head: note('c', 'three') }, { file: 'd.md', head: note('d', 'new') }])
    const later = numberNotes(day1, edited, '2026-03-10')
    expect(later.entries.map(e => [e.n, e.slug])).toEqual([[2, 'b'], [3, 'c'], [4, 'a'], [5, 'd']])
    expect(numberNotes(later, edited, '2026-03-11').entries.map(e => e.slug)).toEqual(['a', 'b', 'c', 'd'])
    // The unchanged lines are the same text, so the cached start of the list is the same.
    expect(systemText(later, edited)).toContain('2. b: two\n3. c: three')
  })
})

describe('the request and the answer', () => {
  test('system list is cached for an hour; the message comes last; tool is forced; context cut', () => {
    const list = noteList([{ file: 'a.md', head: note('a', 'one') }])
    const req = buildRequest('claude-haiku-5-5', systemText(numberNotes(null, list, 'd'), list), userText([{ who: 'owner', text: 'q'.repeat(900) }, { who: 'agent', text: 'a' }, { who: 'owner', text: 'third' }], 'the message')) as any
    expect(req.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(req.tool_choice).toEqual({ type: 'tool', name: 'pick_notes' })
    expect(req.tools).toHaveLength(1)
    const user = req.messages[0].content as string
    expect(user.endsWith('Message:\nthe message')).toBe(true)
    expect(user).not.toContain('q'.repeat(900))
    expect(user).toContain('agent: a')
    expect(user).toContain('owner: third')
    expect(user.split('\n').filter(l => l.startsWith('owner: q')).length).toBe(0) // only the last two lines
  })
  test('at most 3 picks, unknown and repeated numbers dropped', () => {
    const body = { content: [{ type: 'tool_use', name: 'pick_notes', input: { notes: [9, 1, 1, 2, 3, 4, 5, 'x', 2.5] } }], usage: {} }
    expect(readAnswer(body, new Set([1, 2, 3, 4, 5]))!.picks).toEqual([1, 2, 3])
    expect(MAX_PICKS).toBe(3)
    expect(readAnswer({ content: [{ type: 'text', text: 'hi' }] }, new Set([1]))).toBeNull()
  })
  test('a model with no known price has no cost, and is refused', async () => {
    expect(costOf('claude-haiku-5-5', { input_tokens: 1_000_000 })).toBeGreaterThan(0)
    expect(costOf('some-other-model', { input_tokens: 5 })).toBeNull()
    const h = harness({}, { NOTE_PICKER_MODEL: 'some-other-model' })
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(h.calls).toEqual([])
    expect(h.warns[0]).toContain('no known price')
  })
})

describe('which messages', () => {
  test('only the owner\'s own chat message of 3 words or more', () => {
    expect(eligible(owner, MSG)).toBe(true)
    expect(eligible({ ...owner, role: 'member' }, MSG)).toBe(false)
    expect(eligible({ id: 'm1', thread: 'main' }, MSG)).toBe(false) // identity unknown
    expect(eligible({ ...owner, kind: 'reaction' }, MSG)).toBe(false)
    expect(eligible({ ...owner, source_app: 'chatapp' }, MSG)).toBe(false)
    expect(eligible(owner, 'ok thanks')).toBe(false)
  })
  test('off sends nothing, not even a read of the key', async () => {
    const h = harness({}, { NOTE_PICKER: 'off' })
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(h.calls).toEqual([])
    expect(readdirSync(botDir)).not.toContain('.watchdog')
  })
  test('a member\'s message, mail and a scheduled prompt send nothing', async () => {
    for (const meta of [{ ...owner, role: 'member' }, { id: 'm1', thread: 'main', kind: 'mail' }, { id: 'm1', thread: 'main', source_app: 'schedule' }, { id: 'm1', thread: 'main' }]) {
      const h = harness()
      expect(await runPick(h.deps, meta)).toBeNull()
      expect(h.calls).toEqual([])
    }
  })
  test('under 3 words sends nothing', async () => {
    const h = harness({ threadTail: () => thread('m1', 'ok thanks') })
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(h.calls).toEqual([])
  })
})

describe('a pick', () => {
  test('is logged with names, not the message; the file is owner-only; sends the key as a header only', async () => {
    const h = harness({}, { NOTE_PICKER_WORKSPACE: 'wrkspc_demo' }, async () => answer([1, 2, 99], { input_tokens: 1000, output_tokens: 20, cache_read_input_tokens: 5000 }))
    const line = await runPick(h.deps, owner)
    expect(line!.picked).toEqual(['chat-style', 'release-steps'])
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]!.url).toBe('https://api.anthropic.com/v1/messages')
    expect(h.calls[0]!.headers['x-api-key']).toBe(SECRET)
    expect(h.calls[0]!.headers['anthropic-workspace-id']).toBe('wrkspc_demo')
    expect(h.calls[0]!.body).not.toContain(SECRET)
    expect(h.calls[0]!.body).toContain(MSG)
    const logPath = join(pickerDir(botDir), LOG_NAME)
    const text = readFileSync(logPath, 'utf8')
    expect(text).not.toContain(MSG)
    expect(text).not.toContain('release the framework')
    expect(text).not.toContain(SECRET)
    expect(statSync(logPath).mode & 0o077).toBe(0)
    const rec = JSON.parse(text.trim())
    expect(rec).toMatchObject({ id: 'm1', thread: 'main', picked: ['chat-style', 'release-steps'], repeated: 0 })
    expect(rec.tokens).toEqual({ input: 1000, output: 20, cacheWrite: 0, cacheRead: 5000 })
    expect(rec.usd).toBeGreaterThan(0)
    // The same notes again in this session count as repeats.
    const again = await runPick(h.deps, owner)
    expect(again!.repeated).toBe(2)
  })
  test('the log keeps 30 days', () => {
    const now = Date.parse('2026-03-10T00:00:00Z')
    const keep = JSON.stringify({ ts: '2026-03-01T00:00:00Z' })
    const drop = JSON.stringify({ ts: '2026-01-01T00:00:00Z' })
    expect(pruneLog(`${drop}\n${keep}\n`, now)).toBe(keep + '\n')
  })
  test('a slow call does not hold it up past its limit, and a failing one is just a warning', async () => {
    const slow = harness({ limitMs: 30 }, {}, () => new Promise(() => {}))
    const t0 = Date.now()
    expect(await runPick(slow.deps, owner)).toBeNull()
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(slow.warns[0]).toContain('timed out')
    expect(readMonthUsd(slow.deps.botDir, slow.deps.now?.() ?? Date.now())).toBeGreaterThan(0) // it may have been billed: counted at its most
    expect(CALL_LIMIT_MS).toBe(5000)
    const bad = harness({}, {}, async () => { throw new Error(`boom with ${SECRET} inside`) })
    expect(await runPick(bad.deps, owner)).toBeNull()
    expect(bad.warns.join('\n')).not.toContain(SECRET)
    const refused = harness({}, {}, async () => ({ ok: false, status: 401, json: async () => ({}) }))
    expect(await runPick(refused.deps, owner)).toBeNull()
    expect(refused.warns[0]).toContain('401')
  })
  test('the monthly limit stops it, says so once, and starts again next month', async () => {
    let t = Date.parse('2026-03-10T12:00:00Z')
    const h = harness({ now: () => t }, { NOTE_PICKER_MONTHLY_USD: '0.0001' }, async () => answer([1], { input_tokens: 1_000_000, output_tokens: 0 }))
    expect(await runPick(h.deps, owner)).not.toBeNull() // spends over the limit
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(h.calls).toHaveLength(1)
    expect(h.warns.filter(w => w.includes('limit'))).toHaveLength(1)
    t = Date.parse('2026-04-02T12:00:00Z')
    expect(await runPick(h.deps, owner)).not.toBeNull()
    expect(h.calls).toHaveLength(2)
  })
})

describe('show', () => {
  test('NOTE_PICKER=show is its own mode, with the same picks as log', async () => {
    expect(parseSettings({ NOTE_PICKER: 'show' }).mode).toBe('show')
    expect(parseSettings({ NOTE_PICKER: 'Show ' }).warnings).toEqual([])
    expect(parseSettings({ NOTE_PICKER: 'shown' }).warnings[0]).toContain('not off, log or show')
    const h = harness({}, { NOTE_PICKER: 'show' }, async () => answer([2]))
    expect((await runPick(h.deps, owner))!.picked).toEqual(['release-steps'])
  })
  test('what was picked goes to onPicked with its description, before the line; the line says what was shown', async () => {
    const got: unknown[] = []
    const h = harness({ onPicked: picks => { got.push(picks); expect(readPickLog(botDir)).toEqual([]); return { shown: picks.map(p => p.slug), late: false } } }, { NOTE_PICKER: 'show' }, async () => answer([1, 2]))
    const line = await runPick(h.deps, owner)
    expect(got).toEqual([[{ slug: 'chat-style', description: 'How the owner likes replies: short' }, { slug: 'release-steps', description: 'How a release is cut and checked' }]])
    expect(line).toMatchObject({ picked: ['chat-style', 'release-steps'], shown: ['chat-style', 'release-steps'] })
    expect(line).not.toHaveProperty('late')
    expect(readPickLog(botDir)[0]).toMatchObject({ shown: ['chat-style', 'release-steps'] })
  })
  test('late: the line says so and shows nothing; nothing picked is told too', async () => {
    const late = harness({ onPicked: () => ({ shown: [], late: true }) }, { NOTE_PICKER: 'show' })
    const line = await runPick(late.deps, owner)
    expect(line).toMatchObject({ late: true })
    expect(line).not.toHaveProperty('shown')
    let told: unknown = null
    const none = harness({ onPicked: p => { told = p; return { shown: [], late: false } } }, { NOTE_PICKER: 'show' }, async () => answer([]))
    expect((await runPick(none.deps, owner))!.picked).toEqual([])
    expect(told).toEqual([])
  })
  test('log never shows: no onPicked from the channel, and the line is as before', async () => {
    const h = harness()
    const line = await runPick(h.deps, owner)
    expect(Object.keys(line!).sort()).toEqual(['id', 'ms', 'picked', 'repeated', 'thread', 'tokens', 'ts', 'usd', 'via'])
  })
  test('note-picks counts what was shown and what came late', () => {
    const l = (extra: Partial<PickLine>): PickLine => ({ ts: '2026-03-10T00:00:00Z', id: 'x', thread: 'main', picked: ['a'], repeated: 0, ms: 300, tokens: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, usd: 0, ...extra })
    const s = summarize([l({ shown: ['a'] }), l({ late: true }), l({}), l({ shown: ['a', 'b'] })], 0)
    expect([s.shown, s.late]).toEqual([2, 1])
    const out = formatSummary(s)
    expect(out).toContain('Shown to the agent with the message: 2 messages; came too late to go with it: 1 pick')
    expect(out).toContain('shown: a, b')
    expect(out).toContain('  late')
    expect(formatSummary(summarize([l({})], 0))).not.toContain('Shown to the agent')
  })
})

describe('the key', () => {
  test('a key file others can read is refused, and the key is in no message', async () => {
    chmodSync(join(root, 'key'), 0o644)
    const h = harness()
    expect(await runPick(h.deps, owner)).toBeNull()
    expect(h.calls).toEqual([])
    expect(h.warns.join('\n')).toContain('others')
    expect(h.warns.join('\n')).not.toContain(SECRET)
  })
  test('no key file set, a missing one and an empty one say why, without a call', async () => {
    for (const env of [{ NOTE_PICKER_KEY_FILE: '', NOTE_PICKER_VIA: 'api' }, { NOTE_PICKER_KEY_FILE: join(root, 'nope') }] as Record<string, string>[]) {
      const h = harness({}, env)
      expect(await runPick(h.deps, owner)).toBeNull()
      expect(h.calls).toEqual([])
      expect(h.warns).toHaveLength(1)
    }
  })
})

describe('note-picks', () => {
  const line = (picked: string[], id: string): PickLine => ({ ts: '2026-03-10T00:00:00Z', id, thread: 'main', picked, repeated: 0, ms: 300, tokens: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, usd: 0.001 })
  test('counts empty picks and repeats', () => {
    const s = summarize([line(['a'], '1'), line([], '2'), line(['a', 'b'], '3')], 0.5)
    expect(s.total).toBe(3)
    expect(s.empty).toBe(1)
    expect(s.repeatedNotes).toEqual([{ name: 'a', count: 2 }])
    const out = formatSummary(s)
    expect(out).toContain('picked nothing for 1 (33%)')
    expect(out).toContain('a x2')
    expect(out).toContain('$0.5000')
  })
  test('an empty log reads plainly', () => {
    expect(readPickLog(botDir)).toEqual([])
    expect(formatSummary(summarize([], 0))).toContain('No picks')
  })
})

describe('who, what it costs', () => {
  test('with no person on the message, only the owner\'s own ways to sign in on this computer count', () => {
    const base = { id: 'm1', thread: 'main', via: 'this computer' }
    const text = 'where is the spare key kept'
    for (const auth of ['passkey', 'password', 'PIN', 'recovery code']) expect(eligible({ ...base, auth }, text)).toBe(true)
    for (const auth of ['approved device', 'trusted network', '', undefined]) expect(eligible({ ...base, auth }, text)).toBe(false)
    expect(eligible({ ...base, auth: 'passkey', via: 'demo-host' }, text)).toBe(false)
    expect(eligible({ ...base, auth: 'passkey', role: 'member' }, text)).toBe(false)
    expect(eligible({ ...base, auth: 'passkey', person_id: 'p1' }, text)).toBe(false)
    expect(eligible({ ...base, auth: 'passkey', source_app: 'chatapp' }, text)).toBe(false)
  })

  test('a prompt over the long limit costs more; a call with no answer is counted at its most', () => {
    expect(costOf('claude-haiku-5-5', { cache_read_input_tokens: 100_000 })).toBeCloseTo(0.001, 6)
    expect(costOf('claude-haiku-5-5', { cache_read_input_tokens: 100_001 })).toBeCloseTo(0.005, 6)
    expect(costUnknown('claude-haiku-5-5', 'x'.repeat(30_000))).toBeCloseTo(0.00203, 5)
  })
})
