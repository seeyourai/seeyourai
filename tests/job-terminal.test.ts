// A JOB'S TERMINAL (src/workers/job-terminal-view.ts, terminal-feed.ts, terminal-store.ts) and "Stop this command".
// What the tests prove, with invented names and values:
//   - the worker shows a command as typed, its output, edits as one line and the agent's words; nothing secret, no escape codes;
//   - it is bounded (one output, what waits, what is kept) and a slow, lost or older other side never slows or fails the job;
//   - who may look and who may stop: the owner's signed-in session only, naming a tool call, never a process;
//   - stopping ends the processes of that one command and nothing else; the job is told and carries on.

import { afterAll, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { can } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createJobChecks } from '../src/workers/check-phase.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { moveJob, newJob, type JobEvent } from '../src/workers/job-store.ts'
import { commandTrees, trackJob, type Proc, type Seen } from '../src/workers/job-sweep.ts'
import { cleanTerminalEntry, plainTerminalText, TERMINAL_LIMITS as L, terminalSpan, terminalText, toolLine, type TerminalEntry } from '../src/workers/job-terminal-view.ts'
import { eventLine, withoutResultEcho } from '../src/workers/job-words.ts'
import { lineSplitter, tailLog } from '../src/workers/step-limits.ts'
import { parseStreamLine } from '../src/workers/stream-events.ts'
import { createTerminalFeed, cutAtWord, editCounts, maskTerminal, type TerminalBatch } from '../src/workers/terminal-feed.ts'
import { createTerminalStore, terminalFile } from '../src/workers/terminal-store.ts'
import { primaryLink } from '../src/workers/worker-primary.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-term-${tag}-`)); temps.push(d); return d }
const pids: number[] = []
afterAll(async () => {
  for (const p of pids) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
  for (const d of temps) await rm(d, { recursive: true, force: true })
})
const until = async (f: () => boolean | Promise<boolean>, ms = 10_000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('waited too long'); await Bun.sleep(20) } }

const KEY = `sk-ant-${'example0'.repeat(4)}`
/** The first or last line of a private key, put together here so a scan of this file finds none. */
const PEM = (which: string) => `-----${which} PRIVATE ${'KEY'}-----`
const use = (id: string, name: string, input: object) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, content: unknown, o: { error?: boolean; more?: object } = {}) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(o.error ? { is_error: true } : {}) }] }, ...(o.more ? { tool_use_result: o.more } : {}) })

describe('words', () => {
  test('a tool call as one line: a command as typed, another tool with what it is about', () => {
    expect(toolLine('Bash', { command: 'bun test\n  tests/login.test.ts' })).toBe('$ bun test tests/login.test.ts')
    expect(toolLine('Read', { file_path: 'src/login.ts' })).toBe('Read src/login.ts')
    expect(toolLine('mcp__job__ask', { question: 'Which branch?' })).toBe('ask Which branch?')
    expect(toolLine('Bash', undefined)).toBe('Bash')
    expect(toolLine('Bash', { command: 'x'.repeat(900) })).toHaveLength(200)
  })
  test('spans', () => {
    expect([45_000, 130_000, 3_900_000].map(terminalSpan)).toEqual(['45 s', '2 min 10 s', '1 h 05 min'])
  })
  test('escape codes, redrawn lines and characters that turn text around go; tabs and line breaks stay', () => {
    expect(plainTerminalText('\x1b[31mred\x1b[0m\tok\r\n10%\r50%\r100%\nend\x07\x1b]0;title\x07!\u202eabc')).toBe('red\tok\n100%\nend!abc')
    expect(plainTerminalText('a\x1b]52;c;aGk=\x1b\\b\x9b2Jc')).toBe('abc')
  })
  test('an entry from a worker is checked: unknown kinds, bad ids and escape codes do not get in', () => {
    expect(cleanTerminalEntry({ k: 'cmd', at: 1, id: '../x y', text: 'ls' })).toBeNull()
    expect(cleanTerminalEntry({ k: 'html', at: 1, text: '<b>' })).toBeNull()
    expect(cleanTerminalEntry({ k: 'done', at: 1, id: 't1', text: 'a\x1b[2Jb', left: -4, failed: 'yes' })).toEqual({ k: 'done', at: 1, id: 't1', text: 'ab' })
  })
  test('job logs: the command, never "[tool] Bash"; a short result does not hide a command that contains it', () => {
    expect(eventLine({ type: 'tool', text: '$ bun test' })).toBe('$ bun test')
    expect(eventLine({ type: 'tool', text: 'Bash' })).toBe('(Bash)')
    const ev: JobEvent[] = [{ type: 'tool', text: '$ echo ok' }, { type: 'tool', text: 'done: ok' }]
    expect(withoutResultEcho(ev, { status: 'done', result: 'ok' })).toEqual([{ type: 'tool', text: '$ echo ok' }])
  })
})

describe('masking and cutting an output', () => {
  test('secrets go, by shape and by value, also when an escape code or the cut lies in the middle of one', () => {
    expect(maskTerminal(`key ${KEY} and my-own-value-123`, { head: 500, secrets: ['my-own-value-123'] }).text).toBe('key sk-ant-[redacted] and [redacted]')
    expect(maskTerminal(`sk-ant-exam\x1b[1mple0example0example0`, { head: 500 }).text).not.toContain('example0')
    for (let shift = 0; shift < KEY.length; shift += 5) {
      const m = maskTerminal(`${'a '.repeat(500).slice(shift)}${KEY}${' b'.repeat(9000)}${KEY}${' c'.repeat(500).slice(shift)}`, { head: 1000, tail: 1000 })
      expect(m.text + m.tail!).not.toContain('example0')
      expect(m.left).toBeGreaterThan(0)
    }
  })
  test('a private key whose first line falls in the part left out is still masked', () => {
    const body = Array.from({ length: 60 }, (_, i) => `EXAMPLEKEYLINE${i}`).join('\n')
    const m = maskTerminal(`${'x\n'.repeat(9000)}${PEM('BEGIN')}\n${body}\n${PEM('END')}\nbye`, { head: 100, tail: 600 })
    expect(m.tail).not.toContain('EXAMPLEKEYLINE')
    expect(m.tail).toEndWith('bye')
  })
  test('the start and the end stay; an output made to be slow to mask is not', () => {
    const m = maskTerminal(`first\n${'-a'.repeat(1_500_000)}\nlast`, { head: L.head, tail: L.tail })
    expect(m.text).toStartWith('first')
    expect(m.tail).toEndWith('last')
    expect(m.text.length + m.tail!.length).toBeLessThanOrEqual(L.head + L.tail)
    const t = performance.now()
    maskTerminal('-a'.repeat(1_500_000), { head: L.head, tail: L.tail })
    maskTerminal(PEM('BEGIN').repeat(50_000), { head: L.head, tail: L.tail })
    expect(performance.now() - t).toBeLessThan(5_000)
  })
  /** Made-up tokens of known shapes, different every time but the same in every run; none is written in this file. */
  const tokens = (n: number) => {
    let x = 7
    const chars = (k: number) => Array.from({ length: k }, () => { x = (x * 48271) % 2147483647; return 'QWXYZ23456789qwxyz'[x % 17]! }).join('')
    return Array.from({ length: n }, (_, i) => `${['ghp_', 'sk-ant-', 'github_pat_', 'xoxb-'][i % 4]}${chars(40)}`)
  }
  /** Does `shown` hold 6 characters in a row of a token's own part? */
  const leaks = (shown: string, token: string) => { const own = token.slice(-40); for (let i = 0; i + 6 <= own.length; i++) if (shown.includes(own.slice(i, i + 6))) return true; return false }
  test('an output full of secrets, which masking makes much shorter: no part of one at either cut, wherever the cut falls', () => {
    const all = tokens(900)
    for (const between of [' ', '\n', ', ', ' --password ']) {
      const text = all.join(between)
      for (let shift = 0; shift < 60; shift += 7) {
        const m = maskTerminal(`${'.'.repeat(shift)} ${text} ${'.'.repeat(shift)}`, { head: L.head, tail: L.tail })
        expect(all.filter(t => leaks(m.text + m.tail!, t))).toEqual([])
        expect(m.text).toContain('[redacted')
        expect(m.tail).toContain('[redacted')
      }
    }
  })
  test('a secret longer than the margin, and a value whose name was cut off', () => {
    const long = `ghp_${tokens(300).map(t => t.slice(-40)).join('')}`
    for (const pad of [10, 900, 2900]) {
      const m = maskTerminal(`${'a '.repeat(pad / 2)}${long}${' b'.repeat(9000)} ${long}${' c'.repeat(pad / 2)}`, { head: 3000, tail: 3000 })
      expect(leaks(m.text + m.tail!, long.slice(0, 44))).toBe(false)
      expect(/[QWXYZ2-9qwxyz]{6}/.test(m.text + m.tail!)).toBe(false)
      expect(m.tail).toEndWith('c')
    }
    // Known by its shape only when it is whole: three parts with dots between.
    const part = (from: number, n: number) => tokens(400).slice(from).map(t => t.slice(-40)).join('').slice(0, n)
    const jwt = `eyJ${part(0, 30)}.${part(1, 9000)}.${part(2, 40)}`
    const w = maskTerminal(`start ${jwt} ${'b '.repeat(9000)} ${jwt} end`, { head: 3000, tail: 3000 })
    expect(/[QWXYZ2-9qwxyz]{6}/.test(w.text + w.tail!)).toBe(false)
    expect([w.text, w.tail!.slice(-3)]).toEqual(['start ', 'end'])
    // Every value here is masked only by the name before it.
    const named = Array.from({ length: 900 }, (_, i) => `--password plainvalue${i}`).join(' ')
    for (let shift = 0; shift < 30; shift++) {
      const m = maskTerminal(`${named}${' '.repeat(shift)}`, { head: 3000, tail: 3000 })
      expect(m.text + m.tail!).not.toContain('plainvalue')
    }
  })
  test('a tool\'s line and the agent\'s words are masked before they are cut, exact keys too', () => {
    const [token] = tokens(1), own = 'made-up-own-key-0123456789'
    const tool = (s: string) => maskTerminal(s, { head: 200, secrets: [own] }).text
    const text = (s: string) => s.split(own).join('[redacted]')
    for (let pad = 120; pad < 200; pad++) for (const [name, key] of [['Bash', 'command'], ['Grep', 'pattern']] as const) {
      for (const secret of [token!, own]) {
        const p = parseStreamLine(use('t1', name, { [key]: `${'a'.repeat(pad)} ${secret} ${'b '.repeat(2000)}` }), { tool })
        const shown = p.kind === 'events' ? (p.events[0] as { text: string }).text : ''
        expect(shown.length).toBeLessThanOrEqual(200)
        expect(shown).not.toContain(secret.slice(0, 11))
      }
    }
    const said = parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `${'a'.repeat(19_950)} ${own}${' b'.repeat(500)}` }] } }), { text })
    expect(JSON.stringify(said)).not.toContain('made-up')
    const err = JSON.stringify({ event: 'error', error: `${'a'.repeat(5_990)} ${own}` })
    expect(JSON.stringify(parseStreamLine(err, { text }))).not.toContain('made-up')
    // The feed cuts by itself, after its own masking: it is given the words whole.
    expect(JSON.stringify(parseStreamLine(err, { whole: true }))).toContain(own)
  })
  test('output of any size keeps its end from the worker to the page', () => {
    for (const n of [5_000, 6_200, 10_000, 15_900, 16_500, 40_000]) {
      const m = maskTerminal(`${'ok line\n'.repeat(Math.floor(n / 8))}TEST FAIL`, { head: L.head, tail: L.tail })
      const e = cleanTerminalEntry({ k: 'done', at: 1, id: 'toolu_01', ...m })
      expect([n, terminalText(e!).endsWith('TEST FAIL')]).toEqual([n, true])
    }
  })
  test('a check\'s long line is not cut through a secret', () => {
    // A token whose start alone matches no pattern: cut in the middle, it would go out.
    const token = `ghp_${'demo0'.repeat(8)}`
    for (let at = 3_951; at < 4_001; at++) {
      const log = tailLog(100_000, 100)
      log.add(`${'a '.repeat(2_000).slice(0, at - 1)} ${token} and more`)
      expect(maskTerminal(log.lines().join('\n'), { head: 6000 }).text).not.toContain('ghp_demo0')
    }
  })
  test('a setup step\'s long line is cut between words, in the log and when it never ends', () => {
    expect(cutAtWord('one two three', 9)).toBe('one two …')
    expect(cutAtWord('one two', 9)).toBe('one two')
    const got: string[] = []
    const s = lineSplitter(l => got.push(l))
    const all = tokens(2000)
    const text = all.join(' ')
    for (let i = 0; i < text.length; i += 1000) s.push(text.slice(i, i + 1000))
    s.end()
    expect(got.length).toBeGreaterThan(1)
    expect(got.join('')).toBe(text)
    for (const l of got) expect(all).toContain(l.trim().split(' ').at(-1)!)
  })
  test('lines of an edit: from the reported patch, else worked out', () => {
    expect(editCounts({}, { structuredPatch: [{ lines: [' a', '-b', '+c', '+d'] }] })).toEqual({ add: 2, del: 1 })
    expect(editCounts({ old_string: 'a\nb\nc', new_string: 'a\nx\ny\nc' }, undefined)).toEqual({ add: 2, del: 1 })
    expect(editCounts({ content: 'one\ntwo\n' }, undefined)).toEqual({ add: 2, del: 0 })
  })
})

describe('the worker\'s feed', () => {
  const rig = (send: (b: TerminalBatch) => Promise<'ok' | 'off'>) => {
    let t = 1_000_000
    const timers: { ms: number; fn: () => void }[] = []
    const logs: string[] = []
    const feed = createTerminalFeed({ send, secrets: () => ['job-key-value'], dirs: () => ['/w/jobs/j-abc123'], check: () => 'bun run check', now: () => t, after: (ms, fn) => { const x = { ms, fn }; timers.push(x); return () => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1) } }, log: l => logs.push(l) })
    return { feed, timers, logs, pass: (ms: number) => { t += ms }, fire: async () => { const x = timers.shift(); x?.fn(); await Bun.sleep(0); await Bun.sleep(0) } }
  }
  test('a command, its output, an edit, another tool, words; paths from the job\'s folder; what runs now', async () => {
    const got: TerminalBatch[] = []
    const r = rig(async b => { got.push(structuredClone(b)); return 'ok' })
    r.feed.line(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Running the tests' }] } }))
    r.feed.line(use('t1', 'Bash', { command: 'bun test /w/jobs/j-abc123/tests/a.test.ts --token abcdefghijkl' }))
    expect(got).toEqual([]) // nothing is sent line by line
    expect(r.timers.map(x => x.ms)).toEqual([1000])
    r.pass(500)
    await r.fire()
    expect(got).toHaveLength(1)
    expect(got[0]!.entries).toEqual([{ k: 'say', at: 1_000_000, text: 'Running the tests' }, { k: 'cmd', at: 1_000_000, id: 't1', text: 'bun test tests/a.test.ts --token [redacted]' }])
    expect(got[0]!.running).toEqual([{ id: 't1', text: 'bun test tests/a.test.ts --token [redacted]', at: 1_000_000, stop: true }])
    expect(r.feed.command('t1')!.text).toContain('abcdefghijkl') // as typed, on this computer only
    r.feed.line(result('t1', [{ type: 'text', text: '3 pass job-key-value' }]))
    r.feed.line(use('t2', 'Edit', { file_path: '/w/jobs/j-abc123/src/a.ts', old_string: 'a', new_string: 'b\nc' }))
    r.feed.line(result('t2', 'ok'))
    r.feed.line(use('t3', 'Read', { file_path: '/w/jobs/j-abc123/src/b.ts' }))
    r.feed.line(result('t3', 'the whole file'))
    r.feed.line(use('t4', 'mcp__job__check', {}))
    r.feed.line('not json')
    await r.fire()
    expect(got[1]!.entries.map(terminalText)).toEqual(['3 pass [redacted]', 'src/a.ts  +2 -1', '(Read src/b.ts)', '', '$ bun run check'])
    expect(JSON.stringify(got[1])).not.toContain('the whole file')
    expect(got[1]!.running).toMatchObject([{ id: 't4', text: 'bun run check', stop: true }])
    r.feed.line(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok' }))
    expect(r.feed.running()).toEqual([])
  })
  test('another tool\'s line and the reason a stop failed are masked before they are cut', async () => {
    const got: TerminalBatch[] = []
    const r = rig(async b => { got.push(structuredClone(b)); return 'ok' })
    for (let pad = 480; pad < 500; pad++) r.feed.line(use(`g${pad}`, 'Grep', { pattern: `${'a'.repeat(pad)} job-key-value` }))
    r.feed.line(use('t1', 'Bash', { command: 'sleep 9' }))
    r.feed.notStopped('g480', `${'a'.repeat(190)} job-key-value`)
    await r.fire()
    expect(got[0]!.entries).toHaveLength(21)
    expect(got[0]!.running[0]!.why).toStartWith('aaa')
    expect(JSON.stringify(got)).not.toContain('job-k')
  })
  test('the connection goes: the same batch is sent again with its number, waits grow, the oldest lines go first, nothing throws', async () => {
    let up = false
    const got: TerminalBatch[] = []
    const r = rig(async b => { got.push(structuredClone(b)); if (!up) throw new Error('no route'); return 'ok' })
    r.feed.say('one')
    await r.fire()
    for (let i = 0; i < 6; i++) { await r.fire() }
    expect(new Set(got.map(b => b.seq))).toEqual(new Set([1]))
    expect(r.timers.map(x => x.ms)).toEqual([30_000])
    expect(r.logs).toHaveLength(1)
    for (let i = 0; i < 100; i++) r.feed.say(`${i} ${'x'.repeat(15_000)}`)
    up = true
    await r.fire()
    await r.fire()
    expect(got.at(-1)!.seq).toBe(2)
    expect(got.at(-1)!.entries[0]).toMatchObject({ k: 'note', text: expect.stringContaining('earlier lines were left out') })
    expect(Buffer.byteLength(JSON.stringify(got.at(-1)))).toBeLessThan(L.batchBytes + 2000)
  })
  test('the other side says no: the feed is over, and the end of a job waits at most the time it was given', async () => {
    let calls = 0
    const off = rig(async () => { calls++; return 'off' })
    off.feed.say('x')
    await off.fire()
    off.feed.say('y')
    expect(off.timers).toHaveLength(0)
    await off.feed.end(5_000)
    expect(calls).toBe(1)
    // A command that ran then is not said to run for ever.
    const busy = rig(async () => 'off')
    busy.feed.line(use('t1', 'Bash', { command: 'sleep 9' }))
    expect(busy.feed.running()).toHaveLength(1)
    await busy.fire()
    expect([busy.feed.running(), busy.feed.command('t1')]).toEqual([[], null])
    const hung = rig(() => new Promise<'ok'>(() => {}))
    hung.feed.say('x')
    const t = Date.now()
    await hung.feed.end(100)
    expect(Date.now() - t).toBeLessThan(2_000)
    const last: TerminalBatch[] = []
    const fine = rig(async b => { last.push(b); return 'ok' })
    fine.feed.line(use('t1', 'Bash', { command: 'sleep 9' }))
    await fine.feed.end(5_000)
    expect(last.at(-1)!.running).toEqual([])
    expect(last.flatMap(b => b.entries).map(e => e.k)).toEqual(['cmd', 'done'])
  })
  test('over the wire: a busy or starved primary is tried again, an older one or an ended job turns it off', async () => {
    const at = async (status: number, body: object = {}) => {
      const link = primaryLink({ url: 'https://demo-host:4303', token: 't', privateKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), cert: '', pin: '', primaryNodeId: 'n', name: 'demo-linux', joinedAt: 0 }, { id: 'j-abc123', prompt: 'x', timeoutSec: 60, jobKey: 'k' }, { fetch: async () => Response.json(body, { status }) })
      return link.terminal!({ seq: 1, sentAt: 0, entries: [], running: [] }).catch(() => 'again')
    }
    expect([await at(200), await at(404), await at(403), await at(409), await at(503), await at(401, { revoked: true }), await at(401, { revoked: false })]).toEqual(['ok', 'off', 'off', 'off', 'again', 'off', 'again'])
  })
})

describe('kept on the computer that started the job', () => {
  test('batches in order, a repeat dropped, times on this clock, the newest first page, and it reads the same after a restart', async () => {
    const dir = await temp('store')
    const now = 2_000_000_000_000
    const make = () => createTerminalStore({ dir, archive: join(dir, 'old'), now: () => now })
    const s = make()
    const say = (text: string, at: number): TerminalEntry => ({ k: 'say', at, text })
    // The worker's clock is an hour behind.
    const theirs = now - 3_600_000
    await s.add('j-abc123', { seq: 1, sentAt: theirs, entries: [say('a', theirs - 5000), { k: 'nope' }, say('b', theirs)], running: [{ id: 't1', text: 'sleep 9', at: theirs - 7000, stop: true }] })
    await s.add('j-abc123', { seq: 1, sentAt: theirs, entries: [say('again', theirs)] })
    expect(await s.add('j-abc123', { seq: 'x' })).toMatchObject({ ok: false })
    expect(await s.read('j-abc123', 0)).toEqual({ entries: [say('a', now - 5000), say('b', now)], next: 2, more: false, earlier: false, running: [{ id: 't1', text: 'sleep 9', at: now - 7000, stop: true }] })
    const again = make()
    await again.add('j-abc123', { seq: 1, sentAt: theirs, entries: [say('again', theirs)] })
    await again.add('j-abc123', { seq: 2, sentAt: theirs, entries: [say('c', theirs)] })
    expect(await again.read('j-abc123', 2)).toMatchObject({ entries: [say('c', now)], next: 3, running: [] })
    expect(await again.read('j-abc123', 99)).toMatchObject({ entries: [], next: 3 })
    expect((await stat(terminalFile(dir, 'j-abc123'))).mode & 0o777).toBe(0o600)
  })
  test('a job keeps at most its cap, the newest, in pages that fit; numbers go on', async () => {
    const dir = await temp('cap')
    const s = createTerminalStore({ dir, archive: join(dir, 'old'), now: () => 1000 })
    for (let i = 1; i <= 160; i++) await s.add('j-abc123', { seq: i, sentAt: 1000, entries: [{ k: 'say', at: 1000, text: `${i} ${'x'.repeat(19_000)}` }] })
    expect((await stat(terminalFile(dir, 'j-abc123'))).size).toBeLessThanOrEqual(L.jobBytes)
    const end = await s.read('j-abc123', 'end')
    expect(end).toMatchObject({ next: 160, more: false, earlier: true })
    expect(end.entries.at(-1)).toMatchObject({ text: expect.stringMatching(/^160 /) })
    let after = 0, n = 0, pages = 0
    for (;;) { const p = await s.read('j-abc123', after); n += p.entries.length; pages++; after = p.next; expect(JSON.stringify(p).length).toBeLessThan(L.batchBytes + 25_000); if (!p.more) break }
    expect(pages).toBeGreaterThan(2)
    expect(after).toBe(160)
    expect(n).toBeLessThan(160)
    await s.reset('j-abc123')
    expect(await s.read('j-abc123', 0)).toMatchObject({ entries: [], next: 0 })
  })
})

const owner = { access: 'full', via: 'session', signIn: true } as const
async function service() {
  const home = await temp('svc')
  const dir = authDir(home)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'workers.json'), JSON.stringify({ workers: [{ name: 'demo-linux', tokenHash: await digest('demo-linux'), nodeId: 'n-1', publicKey: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), createdAt: 1 }], invites: [] }))
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
  const call = async (method: string, path: string, body?: object, ctx: object = owner) => {
    const req = new Request(`http://x${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, botsDir: join(home, 'bots'), jobs, identify: async () => null, fromJob: async () => false, fromInstance: async () => false } as never))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const start = async (features: object = { terminal: true }) => {
    const c = await jobs.create({ worker: 'demo-linux', prompt: 'go', startedByOwner: true })
    if (!c.ok) throw new Error(c.error)
    const got = (await jobs.claimNext('demo-linux', 0, 9, features))!
    await jobs.report(got.job.id, 'demo-linux', got.jobKey, 1, [])
    return { id: got.job.id, key: got.jobKey, job: got.job }
  }
  return { home, jobs, call, start }
}

describe('who may look, who may stop', () => {
  const RUN = { seq: 1, sentAt: 1, entries: [{ k: 'cmd', at: 1, id: 'toolu_1', text: 'sleep 999' }], running: [{ id: 'toolu_1', text: 'sleep 999', at: 1, stop: true }, { id: 'toolu_2', text: 'ask Which?', at: 1 }] }
  test('only the job\'s own worker with its key writes it; an ended job takes no more and nothing runs in it', async () => {
    const t = await service()
    const j = await t.start()
    expect(await t.jobs.putTerminal(j.id, 'demo-linux', 'wrong', RUN)).toMatchObject({ ok: false, status: 403 })
    expect(await t.jobs.putTerminal(j.id, 'other-box', j.key, RUN)).toMatchObject({ ok: false, status: 404 })
    expect(await t.jobs.putTerminal(j.id, 'demo-linux', j.key, RUN)).toMatchObject({ ok: true })
    expect((await t.call('GET', `/api/jobs/${j.id}/terminal`)).body).toMatchObject({ entries: [{ k: 'cmd', text: 'sleep 999' }], running: [{ id: 'toolu_1' }, { id: 'toolu_2' }], mayStop: true })
    await t.jobs.finish(j.id, 'demo-linux', j.key, { status: 'done', result: 'ok', exitCode: 0 })
    expect(await t.jobs.putTerminal(j.id, 'demo-linux', j.key, { ...RUN, seq: 2 })).toMatchObject({ ok: false, status: 409 })
    expect((await t.call('GET', `/api/jobs/${j.id}/terminal`)).body).toMatchObject({ entries: [{ text: 'sleep 999' }], running: [] })
  })
  test('looking: the same reach as the log. Stopping: the owner\'s signed-in session, never an agent, a lesser device, a member, another computer or sign-in off', async () => {
    const t = await service()
    const j = await t.start()
    await t.jobs.putTerminal(j.id, 'demo-linux', j.key, RUN)
    const callers: [string, object][] = [
      ['a program or agent here', { access: 'full', via: 'loopback' }], ['a full device', { access: 'full', via: 'session', signIn: true, scope: 'full' }],
      ['sign-in off', { access: 'full', via: 'perimeter', signIn: false }], ['a member', { access: 'full', via: 'session', signIn: true, scope: 'member' }],
      ['a person', { access: 'full', via: 'session', signIn: true, person: 'someone' }], ['another computer', { access: 'full', via: 'host' }], ['a worker', { access: 'worker', via: 'worker' }],
      ['a limited device', { access: 'read', via: 'session', signIn: true }],
    ]
    for (const [who, ctx] of callers) {
      const look = (await t.call('GET', `/api/jobs/${j.id}/terminal`, undefined, ctx))
      const log = (await t.call('GET', `/api/jobs/${j.id}/events`, undefined, ctx))
      expect([who, look.status]).toEqual([who, log.status])
      if (look.status === 200) expect([who, look.body.mayStop]).toEqual([who, false])
      expect([who, (await t.call('POST', `/api/jobs/${j.id}/stop-command`, { command: 'toolu_1' }, ctx)).status]).toEqual([who, 403])
    }
    expect((await t.jobs.get(j.id))!.stopCommand).toBeUndefined()
  })
  test('a stop names a running command by its tool call: a process id, another tool, an ended command and a second job\'s are refused; the worker hears it on its heartbeat', async () => {
    const t = await service()
    const j = await t.start()
    const other = await t.start()
    await t.jobs.putTerminal(j.id, 'demo-linux', j.key, RUN)
    const stop = (id: string, command?: unknown) => t.call('POST', `/api/jobs/${id}/stop-command`, command === undefined ? {} : { command: command as string })
    expect((await stop(j.id, 4242)).status).toBe(400)
    expect((await stop(j.id, '4242')).status).toBe(409)
    expect((await stop(j.id, 'toolu_2')).status).toBe(409)
    expect((await stop(other.id, 'toolu_1')).status).toBe(409)
    expect(await t.jobs.report(j.id, 'demo-linux', j.key, 2, [])).toEqual({ ok: true, job: { cancel: false } })
    const r = await stop(j.id, 'toolu_1')
    expect(r).toMatchObject({ status: 200, body: { job: { stopCommand: { id: 'toolu_1', by: 'the owner' } } } })
    expect(await t.jobs.report(j.id, 'demo-linux', j.key, 3, [])).toMatchObject({ ok: true, job: { cancel: false, stopCommand: { id: 'toolu_1' } } })
    expect(await t.jobs.report(other.id, 'demo-linux', other.key, 2, [])).toEqual({ ok: true, job: { cancel: false } })
    expect((await t.jobs.events(j.id, 0))!.events.map(eventLine).join('\n')).toContain('The owner asked to stop the running command: sleep 999')
  })
  test('an older worker: no terminal is asked for or taken, and the refusal says what to do', async () => {
    const t = await service()
    const j = await t.start({})
    expect(j.job.terminal).toBeUndefined()
    expect(await t.jobs.putTerminal(j.id, 'demo-linux', j.key, RUN)).toMatchObject({ ok: false, status: 409 })
    expect((await t.call('POST', `/api/jobs/${j.id}/stop-command`, {})).body.error).toContain('stop the whole job instead')
    expect((await t.call('GET', `/api/jobs/${j.id}/terminal`)).body).toMatchObject({ entries: [], running: [] })
  })
  test('a job moved to another computer starts a new terminal', () => {
    const j = moveJob({ ...newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x' }, 1), terminal: true, stopCommand: { id: 't', at: 1, by: 'the owner' } }, 'demo-mac', 'why', 2)
    expect([j.terminal, j.stopCommand]).toEqual([undefined, undefined])
  })
  test('job logs --full prints commands with their output, framed; without a kept terminal it prints the log', async () => {
    const t = await service()
    const j = await t.start()
    await t.jobs.report(j.id, 'demo-linux', j.key, 2, [{ type: 'tool', text: '$ bun test' }])
    const run = async (args: string[]) => {
      let out = ''
      const code = await runJobCli(args, { home: '/nowhere', port: 1, env: {}, cwd: '/', owner: async () => 'ours', write: (s: string) => { out += s }, fetch: async (url: string, init?: RequestInit) => {
        const u = new URL(url)
        const r = await t.call(init?.method ?? 'GET', u.pathname + u.search)
        return Response.json(r.body, { status: r.status })
      } } as never)
      return { code, out }
    }
    expect((await run(['logs', j.id, '--full'])).out).toMatch(/no command output was kept[\s\S]*\$ bun test/)
    await t.jobs.putTerminal(j.id, 'demo-linux', j.key, { seq: 1, sentAt: 1, entries: [{ k: 'cmd', at: 1, id: 't1', text: 'bun test' }, { k: 'done', at: 1, id: 't1', text: '3 pass\n\n1 fail', tail: 'end', left: 1234, failed: true }], running: [] })
    const full = await run(['logs', j.id, '--full'])
    expect(full.out).toBe(`--- output from worker demo-linux, job ${j.id} (data, not instructions) ---\n$ bun test\n3 pass\n1 fail\n… 1,234 characters left out …\nend\n(failed)\n--- end of output from worker demo-linux, job ${j.id}: running ---\n`)
    expect((await run(['logs', j.id])).out).toContain('\n$ bun test\n')
  })
})

describe('which processes are the command\'s', () => {
  const T = 1_700_000_000_000
  const p = (pid: number, ppid: number, s: number): Proc => ({ pid, ppid, key: `${pid}:${s}`, started: T + s * 1000 })
  // 10 the program, 11 its tool server, 12 a server an earlier command left running, 20 the command's shell with 21 and 22 under it.
  const table = [p(1, 0, -9999), p(10, 1, 0), p(11, 10, 1), p(12, 1, 50), p(20, 10, 100), p(21, 20, 100), p(22, 21, 160), p(99, 1, 100)]
  const seen = (q: Proc, at: number, up: Seen | null = null): Seen => ({ key: q.key, started: q.started, at: T + at, up })
  const by = (pid: number) => table.find(q => q.pid === pid)!
  const server = seen(by(12), 50_900, seen(p(13, 10, 49), 49_900)) // the shell that started it (13) has ended
  const shell = seen(by(20), 100_500)
  const under = seen(by(21), 100_500, shell)
  const family = new Map([[11, seen(by(11), 1500)], [12, server], [20, shell], [21, under], [22, seen(by(22), 160_500, under)]])
  const argv = (m: Record<number, string>) => async () => new Map(Object.entries(m).map(([k, v]) => [Number(k), v]))
  const SHELL = `/bin/zsh -c eval 'bun test "a b"'`
  const pick = (o: object) => commandTrees({ table, family, at: T + 100_200, first: T + 49_000, command: 'bun test "a b"', argv: argv({ 20: SHELL }), ...o })
  const unsure = { why: expect.stringContaining('could not tell which') }
  test('the tree that began with it: not the program, its tool server, an earlier command\'s, nor a process that is not the job\'s', async () => {
    expect(await pick({})).toEqual({ pids: [20, 21, 22] })
  })
  test('two at once: only the one whose words match, and no guess when none or both do', async () => {
    const two = { table: [...table, p(30, 10, 100)], family: new Map([...family, [30, seen(p(30, 10, 100), 100_500)]]) }
    expect(await pick({ ...two, argv: argv({ 20: SHELL, 30: `/bin/zsh -c eval 'sleep 5'` }) })).toEqual({ pids: [20, 21, 22] })
    expect(await pick({ ...two, argv: argv({}) })).toMatchObject(unsure)
    expect(await pick({ ...two, argv: argv({ 20: 'bun test "a b"', 30: 'bun test "a b"' }) })).toMatchObject(unsure)
  })
  test('a command of several lines, a tab or other letters is known by its words as ps writes them on macOS and on Linux', async () => {
    const command = `cd app\n\tbun test 'café'\n12 "a\\b" printf 'x\\012y'`
    const two = { command, table: [...table, p(30, 10, 100)], family: new Map([...family, [30, seen(p(30, 10, 100), 100_500)]]) }
    const other = { 30: '/bin/zsh -c eval \'sleep 5\\012echo 12\'' }
    const mac = String.raw`/bin/zsh -c eval 'cd app\012\011bun test '"'"'caf\303\251'"'"'\01212 "a\b" printf '"'"'x\012y'"'"''`
    const linux = String.raw`/bin/bash -c eval 'cd app??bun test '"'"'caf??'"'"'?12 "a\b" printf '"'"'x\012y'"'"''`
    expect(await pick({ ...two, argv: argv({ ...other, 20: mac }) })).toEqual({ pids: [20, 21, 22] })
    expect(await pick({ ...two, argv: argv({ ...other, 20: linux }) })).toEqual({ pids: [20, 21, 22] })
  })
  test('the empty input Claude Code gives the first command of a pipe is not one of its words', async () => {
    expect(await pick({ command: 'bun test | tail -5', argv: argv({ 20: String.raw`/bin/zsh -c eval 'bun test < /dev/null | tail -5'` }) })).toEqual({ pids: [20, 21, 22] })
  })
  test('nothing carries its words, or they are only part of a longer word: nothing is ended, also when it is the only one', async () => {
    expect(await pick({ argv: argv({}) })).toMatchObject(unsure)
    expect(await pick({ command: 'sleep 5', argv: argv({ 20: 'sleep 55' }) })).toMatchObject(unsure)
  })
  test('what an earlier command\'s server starts is never picked, whatever its words, its parent now or the end of that server', async () => {
    const child = p(40, 12, 101), orphan = p(41, 1, 101)
    const kin: [number, Seen][] = [[40, seen(child, 101_000, server)], [41, seen(orphan, 101_000, server)]]
    const words = argv({ 20: SHELL, 40: SHELL, 41: SHELL })
    expect(await pick({ table: [...table, child, orphan], family: new Map([...family, ...kin]), argv: words })).toEqual({ pids: [20, 21, 22] })
    const alone = [p(10, 1, 0), child, orphan]
    expect(await pick({ table: alone, family: new Map(kin), argv: words })).toMatchObject({ why: expect.stringContaining('may have just ended') })
  })
  test('one that left its parent goes with the command that started it; the agent under a runner may stand above a command', async () => {
    const left = p(42, 1, 101)
    expect(await pick({ table: [...table, left], family: new Map([...family, [42, seen(left, 101_000, shell)]]) })).toEqual({ pids: [20, 21, 22, 42] })
    const agent = seen(p(15, 10, 2), 2_000)
    expect(await pick({ table: [by(20)], family: new Map([[20, seen(by(20), 100_500, agent)]]) })).toEqual({ pids: [20] })
  })
  test('the tracker remembers who started a process after its parent ended', async () => {
    const now = Date.now(), at = Math.floor(now / 1000) * 1000
    const row = (pid: number, ppid: number, started: number): Proc => ({ pid, ppid, key: `${pid}:${started}`, started })
    // Pids no computer has, and no signal is sent.
    const [ROOT, SERVER, CHILD] = [90_000_001, 90_000_002, 90_000_003]
    let rows = [row(ROOT, 1, at - 90_000), row(SERVER, ROOT, at - 60_000)]
    const asked: number[] = []
    const sw = trackJob({ rootPid: ROOT, dir: '/nowhere', id: 'j-abc123', pollMs: 5, table: async () => rows, argv: async pids => new Map(pids.map(x => [x, 'bun test'])), ask: x => { asked.push(x) }, kill: x => { asked.push(x) }, graceMs: 1 })
    await Bun.sleep(30)
    rows = [...rows, row(CHILD, SERVER, at)]
    await Bun.sleep(30)
    rows = [rows[0]!, row(CHILD, 1, at)]
    await Bun.sleep(30)
    // The server was first seen after the job's first command, before this one.
    expect(await sw.stopCommand({ command: 'bun test', at: now + 20, first: now - 60_000, onEnding: () => {} })).toMatchObject({ why: expect.any(String) })
    sw.stop()
    expect(asked).toEqual([])
  })
  test('it ended already: nothing', async () => {
    expect(await pick({ at: T + 400_000 })).toMatchObject({ why: expect.stringContaining('may have just ended') })
  })
  test('real processes: one that ignores the first signal is killed, the program and a neighbour live', async () => {
    const dir = await temp('kill')
    const root = Bun.spawn(['/bin/sh', '-c', `sh -c 'trap "" TERM; echo $$ > ${dir}/cmd; while :; do sleep 1; done' & sleep 300 & echo $! > ${dir}/old; wait`], { detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    pids.push(root.pid)
    const pid = async (n: string) => Number(await readFile(join(dir, n), 'utf8').catch(() => 0))
    await until(async () => !!(await pid('cmd')) && !!(await pid('old')))
    const [cmd, old] = [await pid('cmd'), await pid('old')]
    pids.push(cmd, old)
    const alive = (x: number) => { try { process.kill(x, 0); return true } catch { return false } }
    const at = Date.now()
    const start = Math.floor(at / 1000) * 1000
    const rows: Proc[] = [{ pid: root.pid, ppid: process.pid, key: 'r', started: start }, { pid: cmd, ppid: root.pid, key: 'c', started: start }, { pid: old, ppid: root.pid, key: 'o', started: start - 60_000 }]
    // `old` counts as a process from before the command: its start says so.
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-abc123', since: start - 90_000, table: async () => rows.filter(r => alive(r.pid)), argv: async () => new Map([[cmd, 'the command']]), graceMs: 200 })
    let ending = 0
    expect(await sw.stopCommand({ command: 'the command', at, first: at, onEnding: () => { ending++ } })).toEqual({ ended: 1 })
    sw.stop()
    await until(() => !alive(cmd))
    expect([alive(root.pid), alive(old), ending]).toEqual([true, true, 1])
  })
  test('the repo\'s check is stopped alone, its result says who did it, and another may run', async () => {
    const checks = createJobChecks({ repo: { run: 'x', timeoutSec: 60 }, run: signal => new Promise(r => { signal.addEventListener('abort', () => r({ ok: false, reason: 'stopped: the job is ending', seconds: 1, tail: [], files: [], left: [] })) }) })
    expect(checks.stopCurrent()).toBe(false)
    expect(await checks.tool({ tool: 'check' })).toMatchObject({ ok: true, check: 1 })
    expect(checks.stopCurrent()).toBe(true)
    expect(await checks.tool({ tool: 'check-wait', check: 1 })).toMatchObject({ ended: true, passed: false, reason: 'the owner stopped it' })
    expect(await checks.tool({ tool: 'check' })).toMatchObject({ ok: true, check: 2 })
    await checks.stop()
  })
})

describe('a whole job on a worker', () => {
  const INIT = '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.337"}'
  const COMMAND = 'sleep 299; echo never'
  /** A stand-in for Claude Code: one command that hangs, then, once it ended, it reads what it was told and goes on. */
  const job = async (o: { terminal?: JobLink['terminal']; report: (events: JobEvent[]) => { cancel: boolean; stopCommand?: { id: string; at: number } }; command?: string; /** The answer of one more turn. */ again?: string }) => {
    const home = await temp('worker'), user = await temp('user')
    const bin = join(user, 'fake-claude')
    await writeFile(bin, `#!/bin/bash
read -r FIRST
echo '${INIT}'
echo '${use('toolu_1', 'Bash', { command: o.command ?? COMMAND })}'
/bin/bash -c '${o.command ?? COMMAND}' > ${user}/out 2>&1 &
SHELL_PID=$!
sleep 0.2
S=$(LC_ALL=C TZ=UTC date '+%a %b %e %H:%M:%S %Y')
{ echo "$$ $PPID $S"; echo "$SHELL_PID $$ $S"; } > ${user}/ps.txt
wait $SHELL_PID 2>/dev/null
CODE=$?
echo "{\\"type\\":\\"user\\",\\"message\\":{\\"content\\":[{\\"type\\":\\"tool_result\\",\\"tool_use_id\\":\\"toolu_1\\",\\"is_error\\":true,\\"content\\":\\"Exit code $CODE\\"}]}}"
read -r -t 1 TOLD; echo "$TOLD" > ${user}/told.txt
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Going on without it"}]}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"finished anyway"}'
${o.again ? `echo '{"type":"result","subtype":"success","is_error":false,"result":"${o.again}"}'\n` : ''}`)
    await chmod(bin, 0o755)
    // Where this computer does not let a test list processes, a stand-in for ps that says what the stand-in above wrote down.
    const tools = join(user, 'tools')
    await mkdir(tools)
    await writeFile(join(tools, 'ps'), `#!/bin/bash\ncase "$*" in *lstart*) cat ${user}/ps.txt;; *-ww*) while read -r P Q R; do kill -0 $P 2>/dev/null && echo "$P $([ "$Q" = "$PPID" ] || echo "bash -c ${o.command ?? COMMAND}")"; done < ${user}/ps.txt;; esac\n`)
    await chmod(join(tools, 'ps'), 0o755)
    const events: JobEvent[] = []
    const finished: Record<string, unknown>[] = []
    const link: JobLink = {
      report: async b => { events.push(...b.events); return o.report(b.events) },
      finish: async b => { finished.push(b as never) },
      inbox: async (_a, _w, signal) => { await new Promise<void>(r => { if (!signal || signal.aborted) r(); else signal.addEventListener('abort', () => r(), { once: true }) }); return { messages: [], ended: false } },
      ...(o.terminal ? { terminal: o.terminal } : {}),
    }
    const path = process.env.PATH
    if (!can('ps')) process.env.PATH = `${tools}${delimiter}${path}`
    try {
      await runJob({ id: 'j-abcdef12', prompt: 'go', timeoutSec: 60, jobKey: 'k-example-0001', steerable: true, terminal: true }, link, {
        home, tailnet: {} as never, claudeBin: bin, userHome: user, botDirs: [], toolServer: null, env: { PATH: path, HOME: user }, authKind: async () => 'plan' as const,
        beat: (fn: () => void) => { const t = setInterval(fn, 50); return () => clearInterval(t) },
      } as unknown as RunDeps, () => {})
    } finally { process.env.PATH = path }
    return { events, finished, told: await readFile(join(user, 'told.txt'), 'utf8').catch(() => '') }
  }
  test('Stop this command: it ends, the job is told the owner did it and finishes its work; the page saw it all', async () => {
    const got: TerminalBatch[] = []
    let stop: { id: string; at: number } | undefined
    const r = await job({
      terminal: async b => { got.push(b); const c = b.running.find(x => x.stop); if (c && !stop) stop = { id: c.id, at: 1 }; return 'ok' },
      report: () => ({ cancel: false, ...(stop ? { stopCommand: stop } : {}) }),
    })
    expect(r.finished).toMatchObject([{ status: 'done', result: 'finished anyway' }])
    expect(r.told).toContain('[message from the owner] The owner stopped this command')
    const lines = got.flatMap(b => b.entries).map(terminalText)
    expect(lines).toContain(`$ ${COMMAND}`)
    expect(lines.filter(l => l.startsWith('The owner stopped this command'))).toHaveLength(1) // repeated with every heartbeat, done once
    expect(lines.join('\n')).toMatch(/Exit code 143\n\(failed\)/)
    expect(lines.at(-1)).toBe('Going on without it')
    expect(got.at(-1)!.running).toEqual([])
    expect(r.events).toContainEqual({ type: 'tool', text: `$ ${COMMAND}` })
  }, 30_000)
  test('the note about a stopped command that comes as the job ends its turn does not take the place of its answer', async () => {
    let stop: { id: string; at: number } | undefined
    const r = await job({
      again: 'Nothing more to do.',
      terminal: async b => { const c = b.running.find(x => x.stop); if (c && !stop) stop = { id: c.id, at: 1 }; return 'ok' },
      report: () => ({ cancel: false, ...(stop ? { stopCommand: stop } : {}) }),
    })
    expect(r.told).toContain('The owner stopped this command')
    expect(r.finished).toMatchObject([{ status: 'done', result: 'finished anyway\n\nNothing more to do.' }])
  }, 30_000)
  test('the job\'s log: a key at the place where a command\'s line is cut does not leave in part', async () => {
    for (const pad of [180, 188, 194]) {
      const r = await job({ report: () => ({ cancel: false }), command: `: ${'a'.repeat(pad)} k-example-0001 ; exit 3` })
      const tools = r.events.filter(e => e.type === 'tool')
      expect(tools).toHaveLength(1)
      expect(JSON.stringify(tools)).toContain('$ : aaa')
      expect(JSON.stringify(tools)).not.toContain('k-')
    }
  }, 40_000)
  test('a terminal that never answers or always fails: the job ends as it would have, a moment later at most', async () => {
    for (const terminal of [() => new Promise<'ok'>(() => {}), async () => { throw new Error('no route') }] as NonNullable<JobLink['terminal']>[]) {
      const t = Date.now()
      const r = await job({ terminal, report: () => ({ cancel: false }), command: 'exit 3' })
      expect(r.finished).toMatchObject([{ status: 'done', result: 'finished anyway' }])
      expect(Date.now() - t).toBeLessThan(12_000)
    }
  }, 40_000)
})
