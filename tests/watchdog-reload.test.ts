import { describe, expect, test } from 'bun:test'
import { refreshContext } from '../src/commands/watchdog.ts'

const ctx = (botCmd: string) => ({ botCmd, botName: 'helperbot' }) as any

function logger() {
  const lines: string[] = []
  return { lines, log: async (m: string) => void lines.push(m) } as const
}

describe('refreshContext', () => {
  test('without a reader keeps the context', async () => {
    const { log, lines } = logger()
    const prev = ctx('claude')
    expect(await refreshContext(prev, undefined, log as any)).toBe(prev)
    expect(lines).toEqual([])
  })

  test('a changed BOT_CMD is used and logged once, without printing it', async () => {
    const { log, lines } = logger()
    const next = ctx('claude --model sonnet --token=s3cret')
    const got = await refreshContext(ctx('claude --model opus'), async () => next, log as any)
    expect(got).toBe(next)
    expect(lines).toEqual(['launch command changed since the last launch; using the new one'])
    expect(lines.join('')).not.toContain('s3cret')
  })

  test('an unchanged BOT_CMD logs nothing', async () => {
    const { log, lines } = logger()
    const got = await refreshContext(ctx('claude'), async () => ctx('claude'), log as any)
    expect(got.botCmd).toBe('claude')
    expect(lines).toEqual([])
  })

  test('a failing reader keeps the previous context and warns', async () => {
    const { log, lines } = logger()
    const prev = ctx('claude')
    expect(await refreshContext(prev, async () => { throw new Error('the file is missing') }, log as any)).toBe(prev)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('keeping the previous settings')
  })
})
