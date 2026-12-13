import { describe, expect, test } from 'bun:test'
import { describeFirstEvent, missingSandboxTool } from '../src/lib/jobs/init-guard.ts'

describe('missingSandboxTool', () => {
  const only = (...have: string[]) => (n: string) => (have.includes(n) ? `/usr/bin/${n}` : null)
  test('does nothing off Linux', () => {
    expect(missingSandboxTool(only(), 'darwin')).toBeNull()
  })
  test('passes with both tools', () => {
    expect(missingSandboxTool(only('bwrap', 'socat'), 'linux')).toBeNull()
  })
  test('names socat', () => {
    expect(missingSandboxTool(only('bwrap'), 'linux')).toBe("Claude Code's sandbox needs socat on Linux: install it (for example: sudo apt install socat)")
  })
  test('names bwrap with the bubblewrap package', () => {
    expect(missingSandboxTool(only('socat'), 'linux')).toContain('sudo apt install bubblewrap')
  })
})

describe('describeFirstEvent', () => {
  test('type, subtype and the first line of the error', () => {
    expect(describeFirstEvent({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '\nsocat missing\nmore' }))
      .toBe('the first event was result/error_during_execution error: socat missing, not the start-up report')
  })
  test('no text', () => {
    expect(describeFirstEvent({ type: 'assistant' })).toBe('the first event was assistant, not the start-up report')
  })
  test('long text is cut', () => {
    expect(describeFirstEvent({ type: 'error', error: { message: 'x'.repeat(500) } }).length).toBeLessThan(300)
  })
})
