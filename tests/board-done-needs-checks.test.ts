// A card with a pull request link is Done only when that pull request is merged or green.
// gh is a stub: no network, no real gh.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/commands/board-cli.ts'
import { loadBoard } from '../src/lib/bot/board.ts'
import { CHECK_CACHE_MS, type GhRunner, type PrCheckOpts } from '../src/lib/bot/board-pr-checks.ts'
import { mkdtemp } from './tmp'

const PR = 'https://github.com/example-org/example-repo/pull/12'
const view = (o: object): { ok: true; out: string } => ({ ok: true, out: JSON.stringify(o) })
const green = view({ state: 'OPEN', statusCheckRollup: [{ name: 'test (ubuntu)', status: 'COMPLETED', conclusion: 'SUCCESS' }] })
const failing = view({ state: 'OPEN', statusCheckRollup: [{ name: 'test (ubuntu)', status: 'COMPLETED', conclusion: 'FAILURE' }, { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }] })

async function rig(gh: GhRunner, withPr: boolean, fn: (run: (args: string[]) => Promise<{ text: string; code: number }>, dir: string, calls: () => number) => Promise<void>): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-done-checks-'))
  try {
    const dir = join(home, 'folders', 'helperbot')
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(dir, { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    let n = 0
    const prChecks: PrCheckOpts = { gh: async a => { n++; return gh(a) }, cache: new Map() }
    const run = (args: string[]) => runBoard(args, { home, env: {}, cwd: home, now: () => new Date(2026, 11, 5, 10, 30), prChecks })
    const id = /\(?([A-Za-z]+-\d+)/.exec((await run(['add', 'Ship it', '--bot', 'helperbot', '--why', 'asked'])).text)![1]!
    if (withPr) await run(['link', id, PR, '--bot', 'helperbot'])
    await fn(args => run([...args.map(a => (a === 'CARD' ? id : a)), '--bot', 'helperbot']), dir, () => n)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
const statusOf = async (dir: string) => (await loadBoard(dir, 'helperbot')).tasks[0]!.status
const cardText = async (dir: string) => { const d = join(dir, 'backlog', 'tasks'); return readFile(join(d, (await readdir(d))[0]!), 'utf8') }

describe('a gh that never answers', () => {
  test('is "checks unknown (gh timed out)": Done is still allowed', async () => {
    const { checkCardPrs } = await import('../src/lib/bot/board-pr-checks.ts')
    const v = await checkCardPrs([{ url: PR }], { gh: () => new Promise(() => {}), after: async () => {}, cache: new Map() })
    expect(v).toEqual({ state: 'unknown', note: 'PR #12 checks unknown (gh timed out)' })
  })
  test('the real gh is off under bun test', async () => {
    const { realGh } = await import('../src/lib/bot/board-pr-checks.ts')
    expect(await realGh(['--version'])).toBeNull()
  })
})

describe('done needs a green pull request', () => {
  test('green checks: done', async () => {
    await rig(async () => green, true, async (run, dir) => {
      const r0 = await run(['done', 'CARD']); if (r0.code) console.log(r0.text); expect(r0.code).toBe(0)
      expect(await statusOf(dir)).toBe('Done')
      expect(await cardText(dir)).not.toContain('checks')
    })
  })
  test('merged: done, even with no checks listed', async () => {
    await rig(async () => view({ state: 'MERGED', statusCheckRollup: [] }), true, async (run, dir) => {
      const r0 = await run(['done', 'CARD']); if (r0.code) console.log(r0.text); expect(r0.code).toBe(0)
      expect(await statusOf(dir)).toBe('Done')
    })
  })
  test('failing: refused with the reason, card stays; moving to Done is refused too', async () => {
    await rig(async () => failing, true, async (run, dir) => {
      const r = await run(['done', 'CARD'])
      expect(r.code).not.toBe(0)
      expect(r.text).toContain('PR #12 checks failing: test (ubuntu)')
      expect(r.text).not.toContain('lint')
      expect(await statusOf(dir)).not.toBe('Done')
      expect((await run(['move', 'CARD', 'Done'])).code).not.toBe(0)
      expect(await statusOf(dir)).not.toBe('Done')
    })
  })
  test('--force: done, and the card says it was forced', async () => {
    await rig(async () => failing, true, async (run, dir) => {
      expect((await run(['done', 'CARD', '--force'])).code).toBe(0)
      expect(await statusOf(dir)).toBe('Done')
      expect(await cardText(dir)).toContain('Forced to Done: PR #12 checks failing: test (ubuntu)')
    })
  })
  test('no gh: done, with a "checks unknown" note', async () => {
    await rig(async () => null, true, async (run, dir) => {
      const r0 = await run(['done', 'CARD']); if (r0.code) console.log(r0.text); expect(r0.code).toBe(0)
      expect(await statusOf(dir)).toBe('Done')
      expect(await cardText(dir)).toContain('PR #12 checks unknown (gh is not installed)')
    })
  })
  test('gh not signed in: done, with a note', async () => {
    await rig(async () => ({ ok: false, out: '' }), true, async (run, dir) => {
      const r0 = await run(['done', 'CARD']); if (r0.code) console.log(r0.text); expect(r0.code).toBe(0)
      expect(await cardText(dir)).toContain('checks unknown')
    })
  })
  test('no pull request link: gh is never asked', async () => {
    await rig(async () => failing, false, async (run, dir, calls) => {
      const r0 = await run(['done', 'CARD']); if (r0.code) console.log(r0.text); expect(r0.code).toBe(0)
      expect(await statusOf(dir)).toBe('Done')
      expect(calls()).toBe(0)
    })
  })
  test('an answer is kept for 60 seconds', async () => {
    let t = 0
    const { checkCardPrs } = await import('../src/lib/bot/board-pr-checks.ts')
    let n = 0
    const o: PrCheckOpts = { gh: async () => { n++; return green }, now: () => t, cache: new Map() }
    await checkCardPrs([{ url: PR }], o)
    t = CHECK_CACHE_MS - 1
    await checkCardPrs([{ url: PR }], o)
    expect(n).toBe(1)
    t = CHECK_CACHE_MS
    await checkCardPrs([{ url: PR }], o)
    expect(n).toBe(2)
  })
})
