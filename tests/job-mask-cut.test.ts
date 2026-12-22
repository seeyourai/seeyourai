// Every text a job sends back has its secrets masked before it is cut: half a secret no longer looks like one.
// The secrets here are made up, and put together at run time.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { cleanEvent, finish, MAX_JOB_EVENT_BYTES, MAX_RESULT_BYTES, newJob, sweep, takeEvents, type Job } from '../src/workers/job-store.ts'
import { helperVerdict } from '../src/workers/job-helper.ts'
import { landRefusal } from '../src/workers/job-landing.ts'
import { carriedVerdict } from '../src/workers/job-verdict.ts'
import { listBundleRefs } from '../src/workers/job-bundle.ts'
import { parseToolCall } from '../src/workers/job-tools.ts'
import { maskSecrets } from '../src/lib/core/mask-secrets.ts'
import { plainTerminalText } from '../src/workers/job-terminal-view.ts'
import { createLineMask, maskTerminal } from '../src/workers/terminal-feed.ts'
import { parseStreamLine } from '../src/workers/stream-events.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-maskcut-')); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const BODY = 'Qz7'.repeat(12)
const TOKEN = ['gh', 'p_', BODY].join('')
const KEY_BODY = 'Mx4'.repeat(16)
const BEGIN = ['-----BEGIN ', 'PRIVATE KEY-----'].join('')
const END = ['-----END ', 'PRIVATE KEY-----'].join('')
/** A text with the token lying across character `at`, after `head`. */
const across = (at: number, head = '') => `${head}${'x '.repeat(at).slice(0, at - head.length - 11)} ${TOKEN} and more words`
/** No part of the token is in it: not its start, not any eight characters of its body. */
const clean = (v: unknown) => {
  const s = JSON.stringify(v)
  expect(s).not.toContain(TOKEN.slice(0, 10))
  expect(s).not.toContain(BODY.slice(0, 8))
  expect(s).not.toContain(KEY_BODY.slice(0, 8))
}

/** One job on a stand-in for a program that prints these lines, then what it says on stderr. */
async function run(o: { out?: string[]; err?: string; code?: number }) {
  const home = await temp()
  const scratch = await temp()
  const bin = join(scratch, 'fake')
  await writeFile(join(scratch, 'out'), (o.out ?? []).map(l => `${l}\n`).join(''))
  await writeFile(join(scratch, 'err'), o.err ?? '')
  await writeFile(bin, `#!/bin/sh\ncat "${join(scratch, 'out')}"\ncat "${join(scratch, 'err')}" >&2\nexit ${o.code ?? 0}\n`)
  await chmod(bin, 0o755)
  const events: { type: string; text?: string }[] = []
  const finished: Record<string, unknown>[] = []
  const logs: string[] = []
  const link: JobLink = {
    report: async b => { events.push(...b.events as never[]); return { cancel: false } },
    finish: async b => { finished.push(b as never) },
  }
  const d = {
    home, tailnet: {} as never, userHome: scratch, botDirs: [], toolServer: null, env: { PATH: '/usr/bin:/bin', HOME: scratch },
    bins: { antigravity: bin }, beat: () => () => {}, setupBeat: () => () => {}, log: (l: string) => { logs.push(l) },
  } as unknown as RunDeps
  const job = { id: 'j-maskcut01', prompt: 'say hi', timeoutSec: 60, jobKey: 'k', harness: 'antigravity' } as WorkerJobPayload
  await runJob(job, link, d, l => { logs.push(l) })
  return { events, end: finished[0] as { status: string; result: string; reason?: string; rawVerdict?: string }, logs, all: { events, finished, logs } }
}

const delta = (text: string) => JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: text } })
const answer = (response: string, status = 'SUCCESS') => JSON.stringify({ event: 'result', result: { status, response } })

describe('what a worker sends back is masked before it is cut', () => {
  test('final words across the result cap, and a link that holds a secret', async () => {
    const r = await run({ out: [answer(`${across(MAX_RESULT_BYTES, `see https://example.com/a?token=${TOKEN} `)}`)] })
    expect(r.end.status).toBe('done')
    expect(r.end.result).toContain('[redacted')
    clean(r.all)
  }, 30_000)

  test('plain output: across the line cap, the result cap, and a private key on several lines', async () => {
    const r = await run({ out: [across(6000), BEGIN, KEY_BODY, KEY_BODY, END, 'after the key', across(MAX_RESULT_BYTES)] })
    expect(r.events.some(e => e.text === 'after the key')).toBe(true)
    clean(r.all)
  }, 30_000)

  test('plain output alone, with a token or a URL password lying across the result cap', async () => {
    const t = await run({ out: [across(MAX_RESULT_BYTES)] })
    expect(t.end.status).toBe('done')
    clean(t.all)
    const lead = 'see https://demo:'
    const u = await run({ out: [`${'x '.repeat(MAX_RESULT_BYTES).slice(0, MAX_RESULT_BYTES - lead.length - 11)} ${lead}${BODY}@example.com/repo and more`] })
    expect(u.end.status).toBe('done')
    clean(u.all)
  }, 30_000)

  test('another step, or a plain line, ends the line of pieces before it', async () => {
    const step = (step_index: number, text: string) => JSON.stringify({ event: 'step_update', step_update: { step_index, step_type: 'agent_response', text_delta: text } })
    const r = await run({ out: [step(1, 'Checking files'), step(3, 'Now fixing'), 'a plain line', step(3, 'after it'), answer('done')] })
    expect(r.events.filter(e => e.type === 'progress').map(e => e.text)).toEqual(['Checking files', 'Now fixing', 'a plain line', 'after it'])
  })

  test('words that come in pieces: a secret split over two is masked', async () => {
    const r = await run({ out: [delta(`the token is ${TOKEN.slice(0, 9)}`), delta(`${TOKEN.slice(9)} ok`), delta('\n'), delta(`last ${TOKEN.slice(0, 20)}`), delta(TOKEN.slice(20)), answer('done')] })
    expect(r.events.filter(e => e.type === 'progress').map(e => e.text)).toEqual(['the token is [redacted: GitHub token] ok', 'last [redacted: GitHub token]'])
    clean(r.all)
  })

  test('why it failed: stderr, across the reason cap and the start of what is kept', async () => {
    const r = await run({ code: 3, err: `${'y '.repeat(40)}${TOKEN} ${'z'.repeat(70)}\n` })
    expect(r.end.status).toBe('failed')
    clean(r.all)
    const long = await run({ code: 3, err: `token ${TOKEN} ${'z '.repeat(232)}` })
    clean(long.all)
    const huge = await run({ code: 3, err: `${TOKEN} ${'w '.repeat(7995)}` })
    clean(huge.all)
  }, 30_000)

  test('an error line and a setup line are masked by shape, not only an API key', () => {
    clean(parseStreamLine(JSON.stringify({ event: 'error', error: across(6000) }), { text: t => createLineMask(10_000)(t)! }))
    const mask = createLineMask(4000)
    const out = [across(4000), BEGIN, KEY_BODY, END, 'next'].map(mask).filter(l => l !== null)
    expect(out.at(-1)).toBe('next')
    clean(out)
    // A header alone in prose takes nothing after it with it.
    expect([`${BEGIN}`, 'the next words.'].map(createLineMask(4000))[1]).toBe('the next words.')
  })
})

describe('the computer that stores it masks too: an older worker masked less', () => {
  const running = () => ({ ...newJob({ id: 'j-maskcut02', worker: 'demo-linux', prompt: 'x' }, 1), status: 'running' as const })

  test('events and links', () => {
    for (const type of ['progress', 'text', 'tool', 'error', 'note']) clean(cleanEvent({ type, text: across(6000) }))
    expect(cleanEvent({ type: 'link', url: `https://example.com/?token=${TOKEN}` })).toBeNull()
    clean(cleanEvent({ type: 'link', url: 'https://example.com/', label: across(80) }))
  })

  test('the result, the reason, lost commits and left-out files', () => {
    const r = finish(running(), 'demo-linux', {
      status: 'failed', result: across(MAX_RESULT_BYTES), reason: across(200), commitsLost: across(500), filesLeft: [{ name: 'a.txt', why: across(200) }],
    }, 2)
    expect(r.ok).toBe(true)
    clean(r)
  })
})

const BEGIN_RSA = ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('')

describe('a private key header', () => {
  const kept = (text: string) => maskTerminal(text, { head: MAX_RESULT_BYTES }).text

  test('only named: the verdict after it is still read', () => {
    const review = [`VERDICT: SHIP`, '', `The test greps for "${BEGIN}" in the log.`, BEGIN, 'It finds it.', '', 'VERDICT: FIX FIRST'].join('\n')
    const job = finish({ ...newJob({ id: 'j-maskcut03', worker: 'demo-linux', prompt: 'x' }, 1), status: 'running' }, 'demo-linux', { status: 'done', result: review }, 2)
    expect(job.ok && helperVerdict(job.job)).toBe('fix')
  })

  test('a cut-off key is masked, whole, numbered, quoted or written in a string; what follows a whole block stays', () => {
    for (const cut of [
      `${BEGIN}\n${KEY_BODY}\n${KEY_BODY}\nMx4Mx4`,
      `${BEGIN_RSA}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,00\n\n${KEY_BODY}`,
      `${BEGIN} ${KEY_BODY} ${KEY_BODY}`,
      `{"key":"${BEGIN}\\n${KEY_BODY}\\n${KEY_BODY}`,
      `> ${BEGIN}\n> ${KEY_BODY}\n> ${KEY_BODY}`,
      `  1\t${BEGIN}\n  2\t${KEY_BODY}\n  3: ${KEY_BODY}`,
    ]) clean(kept(cut))
    expect(kept(`${BEGIN}\n${KEY_BODY}\n${END}\nafter the key`)).toBe('[redacted: private key]\nafter the key')
    expect(kept(`${BEGIN}\n${KEY_BODY}\nthen it stopped`)).toBe('[redacted: private key]\nthen it stopped')
  })

  test('line by line: it opens a block only at the end of a line, for at most 100 lines', () => {
    const named = createLineMask(4000)
    expect([`grep "${BEGIN}" src`, 'done'].map(named)[1]).toBe('done')
    const open = createLineMask(4000)
    const out = [`"${BEGIN}"`, `> ${KEY_BODY}`, `12: ${KEY_BODY}`, ...Array.from({ length: 98 }, () => KEY_BODY), 'shown'].map(open)
    expect(out.slice(1, 101).every(l => l === null)).toBe(true)
    expect(out.at(-1)).toBe('shown')
    const long = createLineMask(4000)
    expect([BEGIN, ...Array.from({ length: 101 }, () => 'word')].map(long).at(-1)).toBe('word')
  })
})

describe('the cuts and the cost', () => {
  test('one very long run is kept up to the limit', () => {
    const run = 'ab'.repeat(MAX_RESULT_BYTES)
    for (const head of [500, MAX_RESULT_BYTES]) expect(maskTerminal(run, { head }).text).toBe(`${run.slice(0, head)}…`)
    clean(maskTerminal(`${'a'.repeat(490)}-${TOKEN}${'b'.repeat(9000)}`, { head: 500 }).text)
  })

  test('a link label and a git error are masked before they are cut', async () => {
    const p = parseToolCall({ tool: 'link', url: 'https://example.com/', label: across(80) })
    expect(p.ok).toBe(true)
    clean(p)
    const r = await listBundleRefs('x.bundle', async () => ({ code: 1, stdout: '', stderr: across(300) }))
    expect(r.ok).toBe(false)
    clean(r)
  })

  test('events past what a job may keep are not masked', () => {
    let read = 0
    const text = 'word '.repeat(18_000)
    const events = Array.from({ length: 20 }, () => ({ get type() { read++; return 'progress' }, text }))
    const step = takeEvents({ ...newJob({ id: 'j-maskcut04', worker: 'demo-linux', prompt: 'x' }, 1), status: 'running' }, 'demo-linux', 1, events, 2)
    expect(step.ok && step.job.take.length).toBe(Math.floor(MAX_JOB_EVENT_BYTES / text.length))
    expect(read).toBe(Math.floor(MAX_JOB_EVENT_BYTES / text.length))
  })

  // A pattern that rescans from every start takes seconds on each of these; the bound is many times what they take.
  test('long runs that could be rescanned from every place in them', () => {
    const long = (head: string, unit: string) => (head + unit.repeat(200_000 / unit.length)).slice(0, 200_000)
    const t = performance.now()
    for (const [head, unit] of [['', 'a.'], ['', 'A_'], ['', 'eyJ-'], ['', 'curl '], ['', 'mysql '], ['authorization:', ' '], ['', '+'], ['-----BEGIN PRIVATE KEY-----\n', '+'], ['', '-----BEGIN PRIVATE KEY----- ']] as const) maskSecrets(long(head, unit))
    plainTerminalText(long('', '\r'))
    expect(performance.now() - t).toBeLessThan(15_000)
  }, 120_000)
})

describe('masking never turns a verdict into SHIP', () => {
  const SHIP = 'VERDICT: SHIP'
  const FIX = 'VERDICT: FIX FIRST'
  const OWNER = 'VERDICT: OWNER DECIDES'
  const commit = 'a'.repeat(40)
  const base = 'b'.repeat(40)
  const reviewer = () => ({ ...newJob({ id: 'j-maskcut05', worker: 'demo-linux', prompt: 'review' }, 1), status: 'running' as const, helper: { commit, base } }) as unknown as Job
  const author = { ...newJob({ id: 'j-maskcut06', worker: 'demo-linux', prompt: 'x' }, 1), repo: 'https://example.com/demo/repo.git', pack: { commit, base } } as unknown as Job
  const ended = (body: Parameters<typeof finish>[2]) => {
    const step = finish(reviewer(), 'demo-linux', body, 2)
    if (!step.ok) throw new Error(step.error)
    return step.job
  }
  const refusal = (helper: Job) => landRefusal(author, [{ helper, trusted: true }], [author])
  const table: [string, string[], 'fix' | 'owner' | null][] = [
    ['FIX FIRST between a named BEGIN and END', [SHIP, BEGIN, FIX, END], 'fix'],
    ['OWNER DECIDES between them', [BEGIN, OWNER, END, SHIP], 'owner'],
    ['an unreadable verdict line between them', [BEGIN, 'Verdict: not sure yet', END, SHIP], null],
    ['a code fence opened between them', [BEGIN, '```', END, SHIP, '```'], null],
    ['a line ending in --token', [SHIP, 'the flag is --token', FIX], 'fix'],
    ['a line ending in Authorization:', [SHIP, 'it sends Authorization:', FIX], 'fix'],
    ['a quoted value over several lines', [SHIP, '"token": "one', FIX, 'two"'], 'fix'],
  ]

  test('a plain SHIP lands', () => expect(refusal(ended({ status: 'done', result: SHIP }))).toBeNull())

  test.each(table)('%s', (_name, lines, verdict) => {
    const job = ended({ status: 'done', result: lines.join('\n') })
    expect(helperVerdict(job)).toBe(verdict)
    expect(refusal(job)).not.toBeNull()
  })

  test.each([
    ['a final verdict between a named BEGIN and END', [BEGIN, 'Final verdict: FIX FIRST', END]],
    ['an unreadable line after --token', ['the flag is --token', 'Verdict: not sure yet']],
    ['an opening code fence', [BEGIN, '```', END]],
  ])('a done summary that hides %s, then a SHIP in the final words', (name, lines) => {
    const summary = lines.join('\n')
    const stored = maskTerminal(summary, { head: MAX_RESULT_BYTES }).text
    const doneCall = { summary: stored, rawVerdict: carriedVerdict(summary, stored), at: 1 }
    const after = name === 'an opening code fence' ? `${SHIP}\n\`\`\`` : SHIP
    const step = finish({ ...reviewer(), doneCall }, 'demo-linux', { status: 'done', result: after }, 2)
    if (!step.ok) throw new Error(step.error)
    expect(helperVerdict(step.job)).toBeNull()
    expect(refusal(step.job)).not.toBeNull()
  })

  test('a worker\'s claim only makes it stricter', () => {
    expect(helperVerdict(ended({ status: 'done', result: SHIP, rawVerdict: 'fix' }))).toBe('fix')
    expect(helperVerdict(ended({ status: 'done', result: SHIP, rawVerdict: 'none' }))).toBeNull()
    expect(helperVerdict(ended({ status: 'done', result: FIX, rawVerdict: 'ship' }))).toBe('fix')
    expect(helperVerdict(ended({ status: 'done', result: 'no verdict', rawVerdict: 'ship' }))).toBeNull()
  })

  test('the worker sends what its words said before it masked them', async () => {
    for (const [, lines, verdict] of table) {
      for (const out of [[answer(lines.join('\n'))], lines]) {
        const r = await run({ out })
        expect(helperVerdict(ended(r.end))).toBe(verdict)
        expect(refusal(ended(r.end))).not.toBeNull()
      }
    }
  }, 60_000)

  test('a reviewer that called done and then went quiet keeps it', () => {
    const job = { ...reviewer(), claimedAt: 1, beatAt: 1, doneCall: { summary: SHIP, rawVerdict: 'fix' as const, at: 1 } }
    expect(helperVerdict(sweep(job, 10 * 60_000, true))).toBe('fix')
  })
})
