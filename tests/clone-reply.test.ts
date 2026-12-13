// A local clone's plain text reaches its thread: the last turn's text out of a Claude Code transcript, the Stop hook, the cap.
import { describe, expect, test } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capReply, lastTurnText, stopHookSettings, REPLY_MAX } from '../src/lib/jobs/clone-reply.ts'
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
    const bridge = { sleep: async () => {}, pollMs: 0 }
    // callBridge waits for a res file: answer it from a side loop.
    const { readdir, writeFile: wf, readFile } = await import('node:fs/promises')
    const bdir = join(dir, 'bridge')
    const answer = (async () => {
      for (let k = 0; k < 500; k++) {
        const names = await readdir(bdir).catch(() => [] as string[])
        const req = names.find(n => n.startsWith('req-'))
        if (req) { sent.push(JSON.parse(await readFile(join(bdir, req), 'utf8'))); await wf(join(bdir, req.replace('req-', 'res-')), JSON.stringify({ ok: true })); return }
        await new Promise(r => setTimeout(r, 5))
      }
    })()
    const r = await runCloneReply(bdir, JSON.stringify({ transcript_path: tp }), { bridge })
    await answer
    expect(r.sent).toBe(true)
    expect(sent).toEqual([{ tool: 'reply', text: 'Hello owner.' }])
    expect(await runCloneReply(bdir, 'nope')).toEqual({ sent: false })
    expect(await runCloneReply(bdir, JSON.stringify({ transcript_path: join(dir, 'missing') }))).toEqual({ sent: false })
  })
})
