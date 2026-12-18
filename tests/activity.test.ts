// Tests for the unified activity timeline (src/commands/activity.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeProjectDir } from '../src/commands/usage.ts'
import { gatherActivity, LOG_TAIL_BYTES, MAIL_STALE_MS, parseHarnessLog, parseTickLog, problemOf } from '../src/commands/activity.ts'
import { mkdtemp } from './tmp'

let home: string
const BOT = 'alpha'

async function setup(): Promise<string> {
  const botDir = join(home, 'brains', BOT)
  await mkdir(join(botDir, 'schedules'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# alpha\n')
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${botDir}\nBOT_CMD='claude'\n`)

  // system: a watchdog log line (local-time bracket timestamp)
  await mkdir(join(botDir, '.watchdog'), { recursive: true })
  await writeFile(join(botDir, '.watchdog', 'harness.log'), '[2026-01-10 01:00:00] launching: claude --model x\n[2026-01-10 01:00:01] some noise that is not interesting\n')

  // mail: a bot→bot message
  const mailDir = join(home, 'mail', BOT, 'seen')
  await mkdir(mailDir, { recursive: true })
  await writeFile(join(mailDir, 'm1.json'), JSON.stringify({ from: BOT, to: 'beta', text: 'ping beta', id: 'm1', ts: '2026-01-10T02:00:00Z' }))

  // chat: a human→bot thread line
  const threadDir = join(home, 'channels', BOT, 'web', 'threads')
  await mkdir(threadDir, { recursive: true })
  await writeFile(join(threadDir, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'hello alpha', ts: '2026-01-10T03:00:00Z', id: 'c1' }) + '\n')
  return botDir
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-activity-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('gatherActivity', () => {
  test('merges mail + chat + system events, newest first', async () => {
    await setup()
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    const kinds = events.map(e => e.kind)
    expect(kinds).toContain('mail')
    expect(kinds).toContain('chat')
    expect(kinds).toContain('system')
    // newest first: chat (03:00) > mail (02:00) > system (01:00 local -> earlier)
    const chatIdx = events.findIndex(e => e.kind === 'chat')
    const mailIdx = events.findIndex(e => e.kind === 'mail')
    expect(chatIdx).toBeLessThan(mailIdx)
    // mail event carries the peer as detail
    expect(events.find(e => e.kind === 'mail')!.detail).toBe('→ beta')
    // only the interesting log line becomes a system event
    expect(events.filter(e => e.kind === 'system')).toHaveLength(1)
    expect(events.find(e => e.kind === 'system')!.text).toContain('launching')
  })

  test('sinceHours filters out older events', async () => {
    await setup()
    // everything in the fixture is from 2026-01-10; with a 1h window against
    // "now" (real clock, far later) nothing recent qualifies.
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, sinceHours: 1 })
    expect(events.length).toBe(0)
  })

  test('respects the limit', async () => {
    await setup()
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, limit: 1 })
    expect(events.length).toBe(1)
  })

  test('reads mail where the bots keep it: BOT_MAIL_DIR, not <home>/mail', async () => {
    const mailRoot = join(home, 'elsewhere')
    await mkdir(join(mailRoot, BOT, 'seen'), { recursive: true })
    await writeFile(join(mailRoot, BOT, 'seen', 'm9.json'), JSON.stringify({ from: BOT, to: 'beta', body: 'from the real mail dir', text: 'from the real mail dir', id: 'm9', ts: '2026-01-10T02:00:00Z' }))
    const was = process.env.BOT_MAIL_DIR
    process.env.BOT_MAIL_DIR = mailRoot
    try {
      const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
      expect(events.filter(e => e.kind === 'mail').map(e => e.text)).toEqual(['from the real mail dir'])
    } finally {
      if (was === undefined) delete process.env.BOT_MAIL_DIR
      else process.env.BOT_MAIL_DIR = was
    }
  })
})

describe('problems', () => {
  // Each line as the watchdog writes it (commands/watchdog.ts, lib/channels/channel-health.ts,
  // commands/delivery.ts), and what it is.
  const cases: [string, string | null][] = [
    ['launching: claude --model x  (cwd=/tmp/x)', null],
    ['agent exited with code 0', null],
    ['agent exited with code 143', null],
    ['agent exited with code 129', null],
    ['agent exited with code 1', 'Crashed'],
    // With what was on its screen after the code (the watchdog may add it): the same verdicts.
    ['agent exited with code 1 — on its screen: "Error: something broke"', 'Crashed'],
    ['agent exited with code -1 — on its screen: "…"', 'Crashed'],
    ['agent exited with code 143 — on its screen: "…"', null],
    ['agent exited with code 0 — on its screen: "Goodbye"', null],
    ['agent exited with code 1300', 'Crashed'],
    ['agent exited after 2.1s (fast exit #1) — backing off 2s before relaunch', 'Crashed'],
    ['agent exited after 1.4s (fast exit #3) — backing off 8s before relaunch', 'Crash loop'],
    ['channel check: telegram@claude-plugins-official never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.', 'Channel down'],
    ['channel check: telegram@claude-plugins-official STILL absent after a settled relaunch — the bot is UP but unreachable there.', 'Channel down'],
    ['channel check: telegram@claude-plugins-official FAILED TO SPAWN — expected a process matching telegram within 45s of launch, found none, across 2 restart(s). GIVING UP on channel restarts.', 'Channel gave up'],
    ['channel check: telegram@claude-plugins-official came up on its own after we gave up — recovered. It was late, not absent; the FAILED TO SPAWN alert above is now stale.', null],
    ['channel check: all declared channels are up after 2 restart(s) — recovered', null],
    ['delivery: CHANNELS UNAVAILABLE (blocked): not allowed. BOT_DELIVERY=channels, so incoming messages are lost', 'Channel down'],
    ['auto_accept: gave up after 60x2s without seeing the dev-channels prompt (bot may be stuck)', 'Stuck on a prompt'],
    ['auto-accepted the dev-channels prompt', null],
    ['push to origin/main FAILED at restart — memory is NOT reaching GitHub', 'Push failed'],
    ["FAILED to restart 'alpha': no session", 'Restart failed'],
  ]
  for (const [line, want] of cases) test(`${want ?? 'not a problem'}: ${line.slice(0, 60)}`, () => expect(problemOf(line)).toBe(want))

  test('the watchdog log: only lines that say something, each problem keeping its error', () => {
    const log = [
      '[2026-01-10 04:15:00] launching: claude',
      '[2026-01-10 04:15:01] some noise that is not interesting',
      '[2026-01-10 04:16:00] channel check: telegram@x FAILED TO SPAWN — expected a process. GIVING UP on channel restarts. ' + 'why '.repeat(60),
      '[2026-01-10 04:20:00] agent exited with code 143',
    ].join('\n')
    const ev = parseHarnessLog(log, 'alpha')
    expect(ev.map(e => [e.kind, e.problem ?? null])).toEqual([['system', null], ['system', 'Channel gave up'], ['system', null]])
    // A problem keeps more than the usual 140 characters: the error is the point of it.
    expect(ev[1]!.text.length).toBeGreaterThan(140)
    expect(ev[1]!.text.length).toBeLessThanOrEqual(400)
  })

  test('a tail that starts mid-line drops its first, partial line', () => {
    const ev = parseHarnessLog('6-01-10 04:15:00] agent exited with code 1\n[2026-01-10 04:16:00] agent exited with code 2\n', 'alpha', true)
    expect(ev.map(e => e.text)).toEqual(['agent exited with code 2'])
  })

  test('a big watchdog log is read from its tail, not whole', async () => {
    const botDir = await setup()
    const old = '[2026-01-01 00:00:00] launching: claude --old\n'
    const filler = '[2026-01-01 00:00:01] noise\n'.repeat(Math.ceil(LOG_TAIL_BYTES / 28) + 10)
    await writeFile(join(botDir, '.watchdog', 'harness.log'), `${old}${filler}[2026-01-10 05:00:00] agent exited with code 1\n`)
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, bot: BOT })
    const sys = events.filter(e => e.kind === 'system')
    expect(sys.map(e => e.problem)).toEqual(['Crashed']) // the old launch is past the tail
  })

  test('a logged-out bot (its auth watch has an outage) is a problem, at the outage start', async () => {
    const botDir = await setup()
    await writeFile(join(botDir, '.watchdog', 'auth-health.json'), JSON.stringify({
      v: 1, outage: { key: 'k', kind: 'authentication_failed', start: '2026-01-10T06:00:00Z', text: 'Login expired · Please run /login', alerted: true }, pendingRecovery: null,
    }))
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    const auth = events.find(e => e.problem === 'Logged out')!
    expect(auth.ts).toBe('2026-01-10T06:00:00.000Z')
    expect(auth.bot).toBe(BOT)
    expect(auth.text).toContain('Login expired')
  })

  test('no outage, no event', async () => {
    const botDir = await setup()
    await writeFile(join(botDir, '.watchdog', 'auth-health.json'), JSON.stringify({ v: 1, outage: null, pendingRecovery: null }))
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    expect(events.filter(e => e.problem)).toEqual([])
  })
})

describe('mail in the list', () => {
  async function pending(ts: string, to = BOT) {
    const inbox = join(home, 'mail', to, 'inbox')
    await mkdir(inbox, { recursive: true })
    await writeFile(join(inbox, 'm2.json'), JSON.stringify({ from: 'beta', to, subject: 'Parcel', text: 'the locker code', id: 'm2', ts }))
  }

  test('carries who it went to, its subject and whether it was delivered', async () => {
    await setup()
    await pending('2026-01-10T02:30:00Z')
    const now = new Date(Date.parse('2026-01-10T02:30:00Z') + MAIL_STALE_MS - 1)
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, now })
    const m = events.find(e => e.kind === 'mail' && e.bot === 'beta')!
    expect([m.peer, m.subject, m.state, m.problem]).toEqual([BOT, 'Parcel', 'pending', undefined])
    expect(events.find(e => e.kind === 'mail' && e.bot === BOT)!.state).toBe('processed')
  })

  test('mail still in a bot\'s inbox after MAIL_STALE_MS was not picked up', async () => {
    await setup()
    await pending('2026-01-10T02:30:00Z')
    const now = new Date(Date.parse('2026-01-10T02:30:00Z') + MAIL_STALE_MS + 1)
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, now })
    const m = events.find(e => e.kind === 'mail' && e.bot === 'beta')!
    expect(m.problem).toBe('Not picked up')
    expect(m.text).toContain(`${BOT} has not read it`)
  })

  test('mail waiting for someone who is not a bot here (an operator inbox) is not a problem', async () => {
    await setup()
    await pending('2026-01-10T02:30:00Z', 'dashboard')
    const now = new Date(Date.parse('2026-01-10T02:30:00Z') + 10 * MAIL_STALE_MS)
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, now })
    expect(events.filter(e => e.problem)).toEqual([])
  })
})

describe('one bot', () => {
  test('?bot= keeps its own events and mail to or from it, nothing of another bot', async () => {
    await setup()
    // a second bot with its own log, and mail between two others
    const other = join(home, 'brains', 'gamma')
    await mkdir(join(other, '.watchdog'), { recursive: true })
    await writeFile(join(other, 'CLAUDE.md'), '# gamma\n')
    await writeFile(join(home, 'bots', 'gamma.env'), `BOT_DIR=${other}\nBOT_CMD='claude'\n`)
    await writeFile(join(other, '.watchdog', 'harness.log'), '[2026-01-10 01:00:00] agent exited with code 1\n')
    const seen = join(home, 'mail', 'gamma', 'seen')
    await mkdir(seen, { recursive: true })
    await writeFile(join(seen, 'm3.json'), JSON.stringify({ from: 'delta', to: 'gamma', text: 'not about alpha', id: 'm3', ts: '2026-01-10T02:10:00Z' }))
    await writeFile(join(seen, 'm4.json'), JSON.stringify({ from: 'gamma', to: BOT, text: 'to alpha', id: 'm4', ts: '2026-01-10T02:20:00Z' }))

    const all = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    expect(new Set(all.events.map(e => e.bot))).toEqual(new Set([BOT, 'gamma', 'delta']))
    const one = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, bot: BOT })
    expect(one.events.every(e => e.bot === BOT || e.peer === BOT)).toBe(true)
    expect(one.events.map(e => e.text)).toContain('to alpha')
    expect(one.events.map(e => e.text)).not.toContain('not about alpha')
  })
})

describe('schedule runs from the tick log', () => {
  const owners = (s: string) => (s === 'solo' ? ['alpha'] : s === 'both' ? ['alpha', 'beta'] : [])
  const log = (lines: string[]) => lines.map((l, i) => `[2026-12-07 08:${String(10 + i).padStart(2, '0')}:00] ${l}`).join('\n')

  test('a typed fire names its bot in the injection line', () => {
    const [e] = parseTickLog(log(['firing: brief (17 * * * *)', 'injecting schedule: brief (1170b body inline) → tmux(helperbot)']), owners)
    expect(e).toMatchObject({ kind: 'schedule', bot: 'helperbot', schedule: 'brief', cron: '17 * * * *', outcome: 'delivered' })
    expect(e!.problem).toBeUndefined()
  })
  test('the bot the firing line names wins; channel delivery is delivered', () => {
    const [e] = parseTickLog(log(['firing: brief (*/5 * * * *) for helperbot', 'schedule brief is due (run r1)', 'schedule brief → channel (run r1, copy 1, 90b)', 'schedule brief is in the session (run r1, channel)', 'schedule brief processed (run r1)']), owners)
    expect(e).toMatchObject({ bot: 'helperbot', outcome: 'delivered' })
  })
  test('an older log with no bot: the one bot that has the schedule, else the fire is left out', () => {
    expect(parseTickLog(log(['firing: solo (0 * * * *)']), owners)[0]?.bot).toBe('alpha')
    expect(parseTickLog(log(['firing: both (0 * * * *)']), owners)).toEqual([])
    expect(parseTickLog(log(['firing: nobody (0 * * * *)']), owners)).toEqual([])
  })
  test('skipped: waiting already, waits again, bot not running', () => {
    for (const l of ['schedule brief is waiting already (run r2)', 'schedule brief waits again (run r1): the channel did not pick it up', 'schedule brief waits: the bot is busy']) {
      const [e] = parseTickLog(log(['firing: brief (0 * * * *) for helperbot', l]), owners)
      expect(e).toMatchObject({ outcome: 'skipped' })
      expect(e!.problem).toBeUndefined()
    }
    const [e] = parseTickLog(log(['firing: brief (0 * * * *)', "tmux session 'helperbot' not running — skipping brief"]), owners)
    expect(e).toMatchObject({ bot: 'helperbot', outcome: 'skipped' })
  })
  test('failed is a problem: NOT delivered, FAILED, no tmux, a later alert by run id', () => {
    for (const l of ['schedule brief NOT delivered: the bot was busy', 'schedule brief FAILED: boom', 'waiting schedule brief failed: x', 'tmux not on PATH — cannot inject brief']) {
      const [e] = parseTickLog(log(['firing: brief (0 * * * *) for helperbot', l]), owners)
      expect(e).toMatchObject({ outcome: 'failed', problem: 'Schedule failed' })
    }
    const [e] = parseTickLog(log(['firing: brief (0 * * * *) for helperbot', 'schedule brief is due (run r9)', 'firing: other (0 * * * *) for helperbot', 'schedule brief (run r9): lost, never seen in the session']), owners)
    expect(e).toMatchObject({ schedule: 'brief', outcome: 'failed', problem: 'Schedule failed' })
  })
  test('a failure stays failed when something later reads delivered; other lines are ignored', () => {
    const evs = parseTickLog(log(['no schedule file: /x/y.md', 'local changes detected — committing', 'firing: brief (0 * * * *) for helperbot', 'schedule brief NOT delivered: x', 'schedule brief delivered after a wait']), owners)
    expect(evs).toHaveLength(1)
    expect(evs[0]!.outcome).toBe('failed')
  })
  test('a tail cut mid-line drops its first line', () => {
    expect(parseTickLog('ne\n' + log(['firing: brief (0 * * * *) for helperbot']), owners, true)).toHaveLength(1)
    expect(parseTickLog('2-07 08:00:00] firing: brief (0 * * * *) for helperbot\n', owners, true)).toHaveLength(0)
  })
  test('gatherActivity reads the tick log from the home, for the right bot only', async () => {
    const dir = await setup()
    await writeFile(join(dir, 'schedules', 'solo.md'), '---\ncron: "0 * * * *"\n---\nhi\n')
    await mkdir(join(home, '.watchdog'), { recursive: true })
    await writeFile(join(home, '.watchdog', 'tick.log'), log(['firing: solo (0 * * * *)', 'schedule solo → channel (run r1, copy 1, 5b)', 'firing: ghost (0 * * * *) for ghostbot']) + '\n')
    const a = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, limit: 50, now: new Date('2026-12-08T00:00:00Z') })
    const s = a.events.filter(e => e.kind === 'schedule')
    expect(s.map(e => [e.bot, e.schedule])).toEqual([['alpha', 'solo']])
    expect((await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, bot: 'beta' })).events.some(e => e.kind === 'schedule')).toBe(false)
  })
})

describe('gatherActivity · failed tool calls', () => {
  const NOW = new Date('2026-01-22T12:00:00Z')
  const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString()
  const use = (ts: string, id: string, name: string, input: unknown) =>
    JSON.stringify({ type: 'assistant', timestamp: ts, sessionId: 'sess1234', message: { id: `m-${id}`, model: 'claude-opus-4-8', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id, name, input }] } })
  const result = (ts: string, id: string, isError: boolean, content: unknown) =>
    JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content }] } })

  test('a failed call is a problem line naming the tool and its error; a good one is not shown', async () => {
    const botDir = await setup()
    const projects = join(home, 'projects')
    await mkdir(join(projects, encodeProjectDir(botDir)), { recursive: true })
    await writeFile(join(projects, encodeProjectDir(botDir), 's.jsonl'), [
      use(at(30), 'tu1', 'Bash', { command: 'make build' }),
      result(at(29), 'tu1', true, 'make: *** No rule to make target\nsecond line'),
      use(at(20), 'tu2', 'Read', { file_path: '/tmp/x.txt' }),
      result(at(20), 'tu2', false, 'fine'),
      use(at(10), 'tu3', 'mcp__web__reply', {}),
      result(at(10), 'tu3', true, [{ type: 'text', text: 'thread not found' }]),
    ].join('\n') + '\n')
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, now: NOW, claudeProjectsDir: projects })
    const tools = events.filter(e => e.kind === 'tool')
    expect(tools.map(e => e.text)).toEqual(['web reply failed: thread not found', 'Bash failed: make: *** No rule to make target'])
    expect(tools.every(e => e.bot === BOT && e.problem === 'Tool failed')).toBe(true)
    expect(tools[1]!.ts).toBe(at(30))
  })
})

describe('learning events', () => {
  const T = Date.parse('2026-01-10T04:00:00Z')
  const job = { id: 'j-1', worker: 'demo-host' }

  test('one row per event: proposed, declined, learned, flagged, held, dream; a held change shows no text', async () => {
    await setup()
    const { makeChange, saveChange } = await import('../src/lib/jobs/brain-changes.ts')
    const rec = (id: string, name: string, now: number, content: string, outside?: string) => makeChange({ id, agent: BOT, kind: 'note', name, op: 'add', content, job: { ...job, ...(outside ? { outside } : {}) }, now })
    await saveChange(home, rec('c-00000001', 'pantry-list', T, 'Pantry list body'))
    await saveChange(home, { ...rec('c-00000002', 'old-idea', T + 1000, 'Old idea body'), state: 'declined', decidedAt: T + 2000 })
    await saveChange(home, { ...rec('c-00000003', 'oven-times', T + 3000, 'The oven takes 12 minutes'), state: 'accepted', decidedAt: T + 4000, flagged: { at: T + 5000 } })
    await saveChange(home, rec('c-00000004', 'secret-lead', T + 6000, 'SECRET BODY TEXT', 'mail'))
    await mkdir(join(home, 'data', BOT, 'dream'), { recursive: true })
    await writeFile(join(home, 'data', BOT, 'dream', 'log.jsonl'), JSON.stringify({ startedAt: new Date(T + 7000).toISOString(), outcome: 'ok', line: 'Read 3 items.' }) + '\n')
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    const l = events.filter(e => e.kind === 'learning')
    expect(l.map(e => e.change).sort()).toEqual(['declined', 'dream', 'flagged', 'held', 'learned', 'proposed'])
    expect(l.every(e => e.bot === BOT)).toBe(true)
    expect(l.find(e => e.change === 'proposed')!.text).toBe('Waiting on you · Note: pantry list')
    // The line is its title; the text is the detail, shown when the row is opened.
    expect(l.find(e => e.change === 'learned')!.text).toBe('Learned · Note: oven times')
    expect(l.find(e => e.change === 'learned')!.detail).toContain('The oven takes 12 minutes')
    expect(l.find(e => e.change === 'held')!.text).toMatch(/^(Note|New skill|New rule), held for review$/)
    expect(JSON.stringify(l)).not.toContain('SECRET')
    expect(JSON.stringify(l)).not.toContain('secret-lead')
    expect(JSON.stringify(l)).not.toContain('Pantry list body')
    const ts = l.map(e => e.ts)
    expect([...ts].sort().reverse()).toEqual(ts)
  })

  test('an agent with no queue or dream log has no learning rows', async () => {
    await setup()
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    expect(events.filter(e => e.kind === 'learning')).toEqual([])
  })
})
