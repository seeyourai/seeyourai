// A local clone's plain text reaches its thread: the last turn's text out of a Claude Code transcript, the Stop hook, the cap.
import { describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capReply, lastTurnText, stopHookSettings, REPLY_MAX, readLastTurnText, TURN_CUT_NOTE, type TranscriptReader } from '../src/lib/jobs/clone-reply.ts'
import { runCloneReply } from '../src/commands/job-tools-server.ts'
import { instanceArgs, instanceHeader } from '../src/lib/jobs/instance.ts'

const L = (o: unknown) => JSON.stringify(o)
const user = (text: string) => L({ type: 'user', message: { role: 'user', content: text } })
const asst = (...content: unknown[]) => L({ type: 'assistant', message: { role: 'assistant', content } })
const text = (t: string) => ({ type: 'text', text: t })
const tool = { type: 'tool_use', id: 't1', name: 'Read', input: {} }
const result = L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'file text' }] } })

describe('lastTurnText', () => {
  test('takes only the text blocks after the last typed message, across tool rounds', () => {
    const t = [
      user('first question'), asst(text('old answer')),
      user('sort the demo notes'), asst({ type: 'thinking', thinking: 'hmm' }, text('Looking.'), tool), result, asst(text('Done: 4 notes sorted.')),
    ].join('\n')
    expect(lastTurnText(t)).toBe('Looking.\n\nDone: 4 notes sorted.')
  })
  test('a turn with no text, or no transcript lines, gives nothing', () => {
    expect(lastTurnText([user('go'), asst(tool), result].join('\n'))).toBe('')
    expect(lastTurnText('')).toBe('')
    expect(lastTurnText('not json\n{"half"')).toBe('')
  })
  test('a user message of text blocks counts as typed; a sidechain does not', () => {
    const typed = L({ type: 'user', message: { role: 'user', content: [text('hello')] } })
    const side = L({ type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [text('subagent talk')] } })
    expect(lastTurnText([asst(text('before')), typed, side, asst(text('Hi there.'))].join('\n'))).toBe('Hi there.')
  })
})

describe('capReply', () => {
  test('trims, cuts at the cap with a marker, keeps short text', () => {
    expect(capReply('  hi \n')).toBe('hi')
    const c = capReply('y'.repeat(REPLY_MAX + 50))
    expect(c.length).toBe(REPLY_MAX)
    expect(c.endsWith('… (cut)')).toBe(true)
  })
})

describe('the Stop hook', () => {
  test('is in the clone\'s launch as its own --settings, quoting the bridge folder', () => {
    const s = stopHookSettings({ selfRun: ['/usr/bin/seeyourai'], bridgeDir: "/tmp/demo host/i-1.bridge" })
    const cmd = JSON.parse(s).hooks.Stop[0].hooks[0].command as string
    expect(cmd).toBe(`'/usr/bin/seeyourai' internal clone-reply --dir '/tmp/demo host/i-1.bridge'`)
    const args = instanceArgs({ bin: 'claude', headerFile: '/h.md', toolServer: { command: '/bin/sh', args: [] }, stopHook: s })
    expect(args[args.indexOf('--settings') + 1]).toBe(s)
  })
  test('the header tells a local Claude clone its plain text is posted', () => {
    const i = { id: 'i-1', agent: 'helperbot', task: 't', base: 'abc', address: 'helperbot+i-1' }
    expect(instanceHeader(i)).toContain('is posted to the thread')
  })
  test('runCloneReply sends the last turn through the bridge; a bad input sends nothing and does not throw', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clone-reply-'))
    const tp = join(dir, 'transcript.jsonl')
    await writeFile(tp, [user('hi'), asst(text('Hello owner.'))].join('\n'))
    const sent: unknown[] = []
    const bridge = { pollMs: 5 }
    const bdir = join(dir, 'bridge')
    // The real runner side of the bridge answers it, as the instance service does.
    const { bridgeRunner } = await import('../src/lib/jobs/tool-bridge.ts')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(bdir, { recursive: true })
    const runner = bridgeRunner(bdir, async c => { sent.push(c); return { ok: true } })
    let stop = false
    const answer = (async () => { while (!stop) { await runner.tick(); await new Promise(r => setTimeout(r, 5)) } })()
    const r = await runCloneReply(bdir, JSON.stringify({ transcript_path: tp }), { bridge })
    stop = true
    await answer
    expect(r.sent).toBe(true)
    expect(sent).toEqual([{ tool: 'reply', text: 'Hello owner.', session: 'transcript' }])
    expect(await runCloneReply(bdir, 'nope')).toMatchObject({ sent: false })
    expect(await runCloneReply(bdir, JSON.stringify({ transcript_path: join(dir, 'missing') }), { wait: { ms: 0, everyMs: 1 } })).toMatchObject({ sent: false })
  })

  // A bridge answered by a stub service; returns what it was sent.
  async function withRunner<T>(answer: (c: unknown) => { ok: boolean; error?: string }, fn: (bdir: string, sent: unknown[]) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'clone-reply-'))
    const bdir = join(dir, 'bridge')
    const { bridgeRunner } = await import('../src/lib/jobs/tool-bridge.ts')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(bdir, { recursive: true })
    const sent: unknown[] = []
    const runner = bridgeRunner(bdir, async c => { sent.push(c); return answer(c) as never })
    let stop = false
    const loop = (async () => { while (!stop) { await runner.tick(); await new Promise(r => setTimeout(r, 5)) } })()
    try { return await fn(bdir, sent) } finally { stop = true; await loop }
  }
  const quick = { wait: { ms: 100, everyMs: 10 }, bridge: { pollMs: 5 } }

  test('the final text lands in the transcript after the hook starts: it is waited for, not lost', async () => {
    await withRunner(() => ({ ok: true }), async (bdir, sent) => {
      const tp = join(bdir, '..', 't.jsonl')
      await writeFile(tp, [user('hi')].join('\n'))
      setTimeout(() => { void writeFile(tp, [user('hi'), asst(text('Here is the answer.'))].join('\n')) }, 40)
      const r = await runCloneReply(bdir, JSON.stringify({ transcript_path: tp }), quick)
      expect(r.sent).toBe(true)
      expect(sent).toEqual([{ tool: 'reply', text: 'Here is the answer.', session: 't' }])
    })
  })
  test("the hook's last_assistant_message is used when the transcript never shows the text, and completes a partial turn", async () => {
    await withRunner(() => ({ ok: true }), async (bdir, sent) => {
      const tp = join(bdir, '..', 't.jsonl')
      await writeFile(tp, [user('hi')].join('\n'))
      expect((await runCloneReply(bdir, JSON.stringify({ transcript_path: tp, last_assistant_message: 'Final answer.' }), quick)).sent).toBe(true)
      await writeFile(tp, [user('hi'), asst(text('Looking.'))].join('\n'))
      expect((await runCloneReply(bdir, JSON.stringify({ transcript_path: tp, last_assistant_message: 'Final answer.' }), quick)).sent).toBe(true)
      await writeFile(tp, [user('hi'), asst(text('Looking.')), asst(text('Final answer.'))].join('\n'))
      expect((await runCloneReply(bdir, JSON.stringify({ transcript_path: tp, last_assistant_message: 'Final answer.' }), quick)).sent).toBe(true)
      expect(sent.map(c => (c as { text: string }).text)).toEqual(['Final answer.', 'Looking.\n\nFinal answer.', 'Looking.\n\nFinal answer.'])
    })
  })
  test('a user line the harness added (isMeta, hook context) after the typed message does not cut the turn', () => {
    const meta = L({ type: 'user', isMeta: true, message: { role: 'user', content: 'Caveat: the messages below were generated by hooks.' } })
    expect(lastTurnText([user('go'), asst(text('Before.')), meta, asst(text('After.'))].join('\n'))).toBe('Before.\n\nAfter.')
  })
  test('when it sends nothing, one line says why (never the text) in the bridge folder; a refusing service is named', async () => {
    await withRunner(() => ({ ok: false, error: 'the instance has ended' }), async (bdir) => {
      const tp = join(bdir, '..', 't.jsonl')
      await writeFile(tp, [user('hi')].join('\n'))
      const none = await runCloneReply(bdir, JSON.stringify({ transcript_path: tp }), quick)
      expect(none).toMatchObject({ sent: false })
      await writeFile(tp, [user('hi'), asst(text('Secret-ish words.'))].join('\n'))
      const refused = await runCloneReply(bdir, JSON.stringify({ transcript_path: tp }), quick)
      expect(refused.why).toContain('the instance has ended')
      const log = await Bun.file(join(bdir, 'clone-reply.log')).text()
      expect(log.split('\n').filter(Boolean)).toHaveLength(2)
      expect(log).toContain('no assistant text')
      expect(log).not.toContain('Secret-ish')
    })
  })
})

import { mergedSettings } from '../src/lib/jobs/instance.ts'
describe('the clone hook joins the agent\'s own settings (Claude Code takes one --settings)', () => {
  const hook = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'reply' }] }] } })
  test('inline agent settings keep their rules and gain the Stop hook; one --settings in the launch', () => {
    const own = JSON.stringify({ permissions: { deny: ['WebFetch'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'own' }] }] } })
    const merged = JSON.parse(mergedSettings(['--settings', own], hook))
    expect(merged.permissions).toEqual({ deny: ['WebFetch'] })
    expect(merged.hooks.Stop.map((h: { hooks: { command: string }[] }) => h.hooks[0]!.command)).toEqual(['own', 'reply'])
    const args = instanceArgs({ bin: 'claude', botCmd: `claude --settings '${own}'`, headerFile: '/h', toolServer: { command: 'x', args: [] }, stopHook: hook })
    expect(args.filter(a => a === '--settings').length).toBe(1)
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!).permissions).toEqual({ deny: ['WebFetch'] })
  })
  test('a settings file is read and merged; an unreadable one stops the clone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clone-settings-'))
    const f = join(dir, 's.json')
    await writeFile(f, JSON.stringify({ permissions: { allow: ['Read'] } }))
    expect(JSON.parse(mergedSettings(['--settings', f], hook)).permissions).toEqual({ allow: ['Read'] })
    expect(() => mergedSettings(['--settings', join(dir, 'missing.json')], hook)).toThrow()
  })
  test('no agent settings: the hook alone', () => {
    expect(JSON.parse(mergedSettings([], hook)).hooks.Stop.length).toBe(1)
  })
})

describe('readLastTurnText: reads from the end', () => {
  const counting = (data: Buffer) => {
    let bytes = 0
    const r: TranscriptReader = { size: data.length, read: (pos, len) => { const b = data.subarray(pos, pos + len); bytes += b.length; return b } }
    return { r, bytes: () => bytes }
  }
  const filler = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 ? asst(text('x'.repeat(900)), tool) : user('question ' + i + ' ' + 'y'.repeat(900))))

  test('a transcript of tens of MB costs only its last turn, with the same text as the whole-file read', () => {
    const lines = [...filler(60_000), user('last question'), asst(text('Looking.'), tool), result, asst(text('Done: 4 notes sorted.'))]
    const jsonl = lines.join('\n') + '\n'
    const data = Buffer.from(jsonl)
    expect(data.length).toBeGreaterThan(50_000_000)
    const c = counting(data)
    expect(readLastTurnText(c.r)).toBe(lastTurnText(jsonl))
    expect(readLastTurnText(c.r)).toBe('Looking.\n\nDone: 4 notes sorted.')
    expect(c.bytes() / 2).toBeLessThan(600 * 1024)
  })

  test('a turn longer than the cap is sent from what was gathered, and says it was cut', () => {
    const lines = [user('go'), ...Array.from({ length: 400 }, (_, i) => asst(text(`part ${i} ` + 'z'.repeat(2000))))]
    const data = Buffer.from(lines.join('\n') + '\n')
    const c = counting(data)
    const out = readLastTurnText(c.r, { chunk: 16 * 1024, cap: 100 * 1024 })
    expect(c.bytes()).toBeLessThanOrEqual(100 * 1024)
    expect(out.startsWith(TURN_CUT_NOTE)).toBe(true)
    expect(out).toContain('part 399 ')
    expect(out).not.toContain('part 0 ')
  })

  test('a transcript with no typed message gives the whole of it, not cut', () => {
    const jsonl = [asst(text('one')), asst(text('two'))].join('\n')
    expect(readLastTurnText(counting(Buffer.from(jsonl)).r, { chunk: 7 })).toBe('one\n\ntwo')
    expect(readLastTurnText(counting(Buffer.alloc(0)).r)).toBe('')
  })

  test('small chunks give the same text as the whole file', () => {
    const jsonl = [user('a'), asst(text('old')), user('b'), asst(text('Looking.'), tool), result, asst(text('End.'))].join('\n')
    expect(readLastTurnText(counting(Buffer.from(jsonl)).r, { chunk: 13 })).toBe(lastTurnText(jsonl))
  })
})
