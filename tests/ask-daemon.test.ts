import { describe, expect, test } from 'bun:test'
import { daemonMachine, daemonStart, type AskDeps } from '../src/commands/ask-daemon.ts'

const deps = (answers: Response[], owner: Awaited<ReturnType<NonNullable<AskDeps['owner']>>> = 'ours') => {
  const asked: string[] = []
  const d: AskDeps = {
    owner: async () => owner,
    fetch: async (url, init) => { asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`); return answers.shift()! },
    sleep: async () => {},
  }
  return { d, asked }
}

describe('asking the dashboard', () => {
  test("only this account's own", async () => {
    for (const owner of ['other', 'unknown', 'none'] as const) {
      const { d, asked } = deps([], owner)
      expect(await daemonStart(1, '/h', 'one', d)).toBeNull()
      expect(await daemonMachine(1, '/h', d)).toBeNull()
      expect(asked).toEqual([])
    }
  })
  test('started at once', async () => {
    const { d, asked } = deps([Response.json({ did: ['Started.'] })])
    expect(await daemonStart(1, '/h', 'one', d)).toEqual(['Started.'])
    expect(asked).toEqual(['POST /api/bot/one/start'])
  })
  test('started later', async () => {
    const { d } = deps([Response.json({ pending: true }, { status: 202 }), Response.json({ job: { what: 'start', running: true } }), Response.json({ job: { what: 'start', running: false, result: { did: ['Late.'] } } })])
    expect(await daemonStart(1, '/h', 'one', d)).toEqual(['Late.'])
  })
  test('it tried and could not: its reason', async () => {
    await expect(daemonStart(1, '/h', 'one', deps([Response.json({ error: 'no claude' }, { status: 500 })]).d)).rejects.toThrow('no claude')
  })
  test('a sign-in, an older dashboard, or no JSON: not asked', async () => {
    for (const r of [() => Response.json({ error: 'login' }, { status: 401 }), () => Response.json({ error: 'x' }, { status: 403 }), () => Response.json({ error: 'x' }, { status: 404 }), () => new Response('<html>', { status: 200 })]) {
      expect(await daemonStart(1, '/h', 'one', deps([r()]).d)).toBeNull()
      expect(await daemonMachine(1, '/h', deps([r()]).d)).toBeNull()
    }
  })
})
