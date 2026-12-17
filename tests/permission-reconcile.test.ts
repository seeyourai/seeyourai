// A prompt answered in the terminal or another channel (lib/channels/permission-reconcile.ts):
// read from the session's transcript, never guessed, and a late Allow is refused.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPermissionRoutes } from '../src/commands/permission-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { appendPermissionLine, foldPermissions, readTail } from '../src/lib/channels/permission-log.ts'
import { reconcilePermissions, resolutionIn, resolutions } from '../src/lib/channels/permission-reconcile.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'

const PID = '0123456789abcdef0123456789abcdef'
const ASKED = '2026-12-02T14:53:00.000Z'
const at = (sec: number) => new Date(Date.parse(ASKED) + sec * 1000).toISOString()
const rec = { tool: 'Bash', input_preview: '{"command":"ls -la","description":"List"}', elided: false, askedAt: ASKED }

const call = (ts: string, input: unknown = { description: 'List', command: 'ls -la' }, id = 'toolu_1', tool = 'Bash') =>
  JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: tool, input }] } })
const result = (ts: string, content: string, is_error = false, id = 'toolu_1') =>
  JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } })
const interrupt = (ts: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } })

describe('what the transcript says of one prompt', () => {
  test('a result for the matching call is an answer elsewhere: allowed when the tool ran', () => {
    expect(resolutionIn(rec, [call(at(-1)), result(at(8), 'total 0')].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    // A command that failed still ran: it was allowed.
    expect(resolutionIn(rec, [call(at(-1)), result(at(8), 'ls: nope: No such file', true)].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
  })

  test('the user refusing is a deny, in both of Claude Code\'s wordings', () => {
    for (const text of ["The user doesn't want to proceed with this tool use. The tool use was rejected.", 'Permission to use Bash has been denied.']) {
      expect(resolutionIn(rec, [call(at(-1)), result(at(8), text, true)].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'deny' })
    }
  })

  test('nothing is claimed without the answer: no result, an old result, another tool or another input', () => {
    expect(resolutionIn(rec, call(at(-1)))).toBeNull()
    // The same command ran a minute BEFORE this prompt: its result is not this prompt's answer.
    expect(resolutionIn(rec, [call(at(-300), undefined, 'toolu_0'), result(at(-290), 'old', false, 'toolu_0'), call(at(-1))].join('\n'))).toBeNull()
    expect(resolutionIn(rec, [call(at(-1), undefined, 'toolu_1', 'Write'), result(at(8), 'ok')].join('\n'))).toBeNull()
    expect(resolutionIn(rec, [call(at(-1), { command: 'rm -rf x' }), result(at(8), 'ok')].join('\n'))).toBeNull()
    expect(resolutionIn(rec, [result(at(8), 'orphan')].join('\n'))).toBeNull()
    expect(resolutionIn({ ...rec, askedAt: 'nope' }, call(at(-1)))).toBeNull()
  })

  test('another call finishing while this one waits does not answer it', () => {
    const lines = [call(at(-1)), call(at(0), { command: 'pwd' }, 'toolu_2'), result(at(2), '/work', false, 'toolu_2')]
    expect(resolutionIn(rec, lines.join('\n'))).toBeNull()
  })

  test('an interrupt after the prompt, with its call seen, is "no longer waiting"; one with no matched call is nothing', () => {
    expect(resolutionIn(rec, [call(at(-1)), interrupt(at(5))].join('\n'))).toEqual({ reason: 'gone' })
    expect(resolutionIn(rec, [interrupt(at(5))].join('\n'))).toBeNull()
  })

  test('a long input cut by Claude Code matches by its start; garbage lines are skipped', () => {
    const cut = { ...rec, input_preview: `{"command":"echo ${'a'.repeat(50)} ⋯ 900 code points elided ⋯ end"}`, elided: true }
    const full = { command: `echo ${'a'.repeat(50)}${'b'.repeat(900)} end` }
    expect(resolutionIn(cut, ['not json', call(at(-1), full), result(at(3), 'done')].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
  })
})

describe('forged words, several prompts, and a call that is still running', () => {
  test('a failing command whose OUTPUT says the user rejected it is still an allowed call', () => {
    for (const out of ['error: user rejected this transaction', "echo: The user doesn't want to proceed (printed by my script)", 'Permission to use sudo has been denied by the host']) {
      expect(resolutionIn(rec, [call(at(-1)), result(at(8), out, true)].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    }
    // Claude Code's own text is the whole start of the result, with nothing before it.
    expect(resolutionIn(rec, [call(at(-1)), result(at(8), "The user doesn't want to proceed with this tool use.", true)].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'deny' })
  })

  const two = [
    { pid: 'p1', ...rec, askedAt: at(0) },
    { pid: 'p2', ...rec, askedAt: at(2) },
  ]
  test('two identical calls asked at once: each prompt has its own call, so one result closes one prompt', () => {
    const lines = [call(at(-1), undefined, 'toolu_a'), call(at(1), undefined, 'toolu_b'), result(at(9), 'done', false, 'toolu_a')].join('\n')
    const found = resolutions(two, lines)
    // The newest call before each prompt is bound once: p1 -> toolu_a (answered), p2 -> toolu_b (no result yet).
    expect(found.get('p1')).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    expect(found.has('p2')).toBe(false)
  })
  test('parallel identical calls: the first prompt takes the first call (FIFO), so the first call finishing closes the first prompt', () => {
    const lines = [call(at(0) , undefined, 'A'), call(at(0.01), undefined, 'B'), result(at(30), 'ok', false, 'A')].join('\n')
    const found = resolutions([{ pid: 'pA', ...rec, askedAt: at(1) }, { pid: 'pB', ...rec, askedAt: at(2) }], lines)
    expect(found.get('pA')).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    expect(found.has('pB')).toBe(false)
  })
  test('the same command run a minute before and asked again: the older result does not close the newer prompt', () => {
    const lines = [call(at(-20), undefined, 'toolu_old'), result(at(-15), 'old run', false, 'toolu_old'), call(at(-1), undefined, 'toolu_new')].join('\n')
    expect(resolutions([{ pid: 'p1', ...rec }], lines).size).toBe(0)
  })
  test('a long Write: two Writes that start alike are told apart by their calls, one each', () => {
    const w = (tail: string) => ({ file_path: '/work/a.txt', content: `${'x'.repeat(300)}${tail}` })
    const prompt = (pid: string, askedAt: string) => ({ pid, tool: 'Write', input_preview: `{"file_path":"/work/a.txt","content":"${'x'.repeat(150)} ⋯ elided ⋯ end"}`, elided: true, askedAt })
    const lines = [call(at(-1), w('one'), 'w1', 'Write'), call(at(1), w('two'), 'w2', 'Write'), result(at(6), 'ok', false, 'w1')].join('\n')
    const found = resolutions([prompt('a', at(0)), prompt('b', at(2))], lines)
    expect(found.get('a')).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    expect(found.has('b')).toBe(false)
  })

  test('a long tool allowed in the terminal that has not finished: progress for it after the prompt means it was let through', () => {
    const progress = JSON.stringify({ type: 'progress', timestamp: at(4), parentToolUseID: 'toolu_1', data: { type: 'bash_progress' } })
    // A hook's progress is not the tool running.
    expect(resolutionIn(rec, [call(at(-1)), JSON.stringify({ type: 'progress', timestamp: at(4), parentToolUseID: 'toolu_1', data: { type: 'hook_progress' } })].join('\n'))).toBeNull()
    expect(resolutionIn(rec, [call(at(-1)), progress].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    // Progress from BEFORE the prompt is not an answer.
    const before = JSON.stringify({ type: 'progress', timestamp: at(-0.5), parentToolUseID: 'toolu_1' })
    expect(resolutionIn(rec, [call(at(-1)), before].join('\n'))).toBeNull()
  })
  test('the agent going on to a later turn, while that call has no result, also means it was let through; its own parallel calls do not', () => {
    const later = JSON.stringify({ type: 'assistant', timestamp: at(30), message: { id: 'msg_2', content: [{ type: 'text', text: 'Next step' }] } })
    expect(resolutionIn(rec, [call(at(-1)), later].join('\n'))).toEqual({ reason: 'elsewhere', behavior: 'allow' })
    const sibling = JSON.stringify({ type: 'assistant', timestamp: at(0.5), message: { id: '', content: [{ type: 'tool_use', id: 'toolu_s', name: 'Read', input: {} }] } })
    expect(resolutionIn(rec, [call(at(-1)), sibling].join('\n'))).toBeNull()
  })
})

describe('closing prompts in the file, and refusing a late Allow', () => {
  let home: string, projects: string, botDir: string, dir: string, file: string
  const writeTranscript = (...lines: string[]) => {
    const t = join(projects, escapeCwd(botDir))
    mkdirSync(t, { recursive: true })
    writeFileSync(join(t, 'sess.jsonl'), lines.join('\n') + '\n')
  }
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-permrec-'))
    projects = join(home, 'projects')
    botDir = join(home, 'folders', 'helperbot')
    mkdirSync(botDir, { recursive: true })
    mkdirSync(join(home, 'bots'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    dir = join(home, 'channels', 'helperbot', 'web')
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'permissions.jsonl')
    appendPermissionLine(file, { t: 'asked', pid: PID, request_id: 'abcde', session: 's1', tool: 'Bash', description: 'List', input_preview: rec.input_preview, elided: false, askedAt: ASKED })
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const now = () => new Date(at(60))

  test('answered in the terminal: the prompt is closed as "elsewhere" with what the transcript shows', () => {
    writeTranscript(call(at(-1)), result(at(8), 'total 0'))
    const [r] = reconcilePermissions(dir, botDir, { projects, now })
    expect(r).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'allow', at: at(60) } })
    expect(foldPermissions(readTail(file))[0]!.state).toBe('closed')
  })

  test('answered here but not yet handed to Claude Code, then answered in the terminal: our answer decided nothing', () => {
    appendPermissionLine(file, { t: 'answer', pid: PID, behavior: 'allow', by: { surface: 'chat', at: at(5) } })
    writeTranscript(call(at(-1)), result(at(4), "The user doesn't want to proceed with this tool use.", true))
    const [r] = reconcilePermissions(dir, botDir, { projects, now })
    expect(r).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'deny' } })
    expect(r!.behavior).toBeUndefined()
    expect(r!.answeredBy).toBeUndefined()
  })

  test('a prompt already handed over (sent) is left alone', () => {
    appendPermissionLine(file, { t: 'answer', pid: PID, behavior: 'allow', by: { surface: 'chat', at: at(5) } })
    appendPermissionLine(file, { t: 'sent', pid: PID, at: at(5) })
    writeTranscript(call(at(-1)), result(at(8), 'total 0'))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]).toMatchObject({ state: 'sent', behavior: 'allow' })
  })

  test('never throws, whatever is on disk', () => {
    mkdirSync(join(projects, escapeCwd(botDir), 'sess.jsonl'), { recursive: true }) // a folder where the transcript should be
    expect(() => reconcilePermissions(dir, botDir, { projects, now })).not.toThrow()
    expect(() => reconcilePermissions(join(home, 'nope', 'nothing'), botDir, { projects, now })).not.toThrow()
    expect(reconcilePermissions(join(home, 'nope', 'nothing'), join(home, 'x'), { projects: join(home, 'missing'), now })).toEqual([])
  })

  test('an unchanged transcript is not read again, and a changed one is', () => {
    writeTranscript(call(at(-1)))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]!.state).toBe('pending')
    writeTranscript(call(at(-1)), result(at(8), 'total 0'))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]!.state).toBe('closed')
  })

  test('a sub-agent\'s prompt: its call and answer are in the session\'s subagents/ transcript, every record a sidechain', () => {
    writeTranscript(JSON.stringify({ type: 'user', timestamp: at(-30), message: { content: [{ type: 'text', text: 'go' }] } }))
    const sub = join(projects, escapeCwd(botDir), 'sess', 'subagents')
    mkdirSync(sub, { recursive: true })
    const side = (l: string) => JSON.stringify({ ...JSON.parse(l), isSidechain: true })
    writeFileSync(join(sub, 'agent-a1.jsonl'), [side(call(at(-1))), side(result(at(8), 'total 0'))].join('\n') + '\n')
    const [r] = reconcilePermissions(dir, botDir, { projects, now })
    expect(r).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'allow' } })
  })

  test('the call stays found after the session writes more than one tail between the prompt and its answer', () => {
    writeTranscript(call(at(-1)))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]!.state).toBe('pending')
    const filler = JSON.stringify({ type: 'user', timestamp: at(3), message: { content: [{ type: 'text', text: 'x'.repeat(200_000) }] } })
    writeTranscript(call(at(-1)), ...Array.from({ length: 8 }, () => filler), result(at(8), 'total 0'))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'allow' } })
  })

  test('no transcript, or no answer in it: nothing changes', () => {
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]!.state).toBe('pending')
    writeTranscript(call(at(-1)))
    expect(reconcilePermissions(dir, botDir, { projects, now })[0]!.state).toBe('pending')
  })

  const OWNER: RouteCtx = { access: 'full', via: 'session', signIn: true }
  const routes = () => {
    const r = createPermissionRoutes({ seeyouraiHome: home, botsDir: join(home, 'bots'), projects, now })
    return (method: string, path: string) => {
      const host = 'demo-host:4300'
      const req = new Request(`http://${host}${path}`, {
        method,
        headers: { host, ...(method === 'POST' ? { origin: `http://${host}`, 'content-type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify({ behavior: 'allow' }) } : {}),
      })
      return r(req, new URL(req.url), { peerIp: '100.64.0.9', ...OWNER })
    }
  }

  test('GET shows it as no longer waiting; a late Allow is refused (409) and the log keeps what really happened', async () => {
    writeTranscript(call(at(-1)), result(at(8), 'total 0'))
    const call_ = routes()
    const list = await (await call_('GET', '/api/bot/helperbot/permissions'))!.json() as { pending: unknown[]; recent: { state: string; closed?: { reason: string; behavior?: string } }[] }
    expect(list.pending).toEqual([])
    expect(list.recent[0]).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'allow' } })
    const late = await call_('POST', `/api/bot/helperbot/permissions/${PID}/answer`)
    expect(late!.status).toBe(409)
    expect(readTail(file).filter(l => l.includes('"t":"answer"'))).toEqual([])
  })

  test('an Allow that arrives before the transcript shows anything is still taken, then the answer elsewhere wins the record', async () => {
    const call_ = routes()
    writeTranscript(call(at(-1)))
    expect((await call_('POST', `/api/bot/helperbot/permissions/${PID}/answer`))!.status).toBe(200)
    writeTranscript(call(at(-1)), result(at(2), 'total 0'))
    const list = await (await call_('GET', '/api/bot/helperbot/permissions'))!.json() as { recent: { state: string; behavior?: string }[] }
    expect(list.recent[0]!.state).toBe('closed')
    expect(list.recent[0]!.behavior).toBeUndefined()
  })
})
