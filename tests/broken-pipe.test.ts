// A closed reader ends a short command quietly; every other error still shows. The real CLI is run
// with a reader that is already gone (`| true`), so its first write meets a closed pipe.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROKEN_PIPE_EXIT, endsQuietly, isBrokenPipe, keepsRunning, quietBrokenPipe, resetQuietBrokenPipe } from '../src/lib/core/broken-pipe.ts'
import { mkdtemp } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')
let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-pipe-')); resetQuietBrokenPipe() })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

/** Runs the CLI with its stdout (or stderr) piped to a reader that exits at once; says how it ended. */
async function runWithGoneReader(args: string[], side: 'stdout' | 'stderr') {
  const redirect = side === 'stdout' ? '2>"$ERR" | true' : '2>&1 >"$OUT" | true'
  const script = `bun "$CLI" ${args.join(' ')} ${redirect}; exit \${PIPESTATUS[0]}`
  const proc = Bun.spawn(['bash', '-c', script], {
    env: { ...process.env, CLI, SEEYOURAI_HOME: home, SEEYOURAI_TEST_SANDBOX: '1', ERR: join(home, 'err.txt'), OUT: join(home, 'out.txt') },
    stdout: 'pipe', stderr: 'pipe',
  })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  const err = side === 'stdout' ? await Bun.file(join(home, 'err.txt')).text() : stdout
  return { code, err: err + stderr }
}

describe('a reader that went away', () => {
  test('stdout: no crash text, exit 141', async () => {
    const r = await runWithGoneReader(['--help', 'all'], 'stdout')
    expect(r.err).not.toContain('EPIPE')
    expect(r.err).not.toContain('at ')
    expect(r.code).toBe(BROKEN_PIPE_EXIT)
  })
  test('stderr: no crash text, the command\'s own failure code kept', async () => {
    // An unknown verb writes its message to stderr and exits 1: that exit stays, it is the real failure.
    const r = await runWithGoneReader(['no-such-verb'], 'stderr')
    expect(r.err).not.toContain('EPIPE')
    expect(r.code).toBe(1)
  })
})

describe('quietBrokenPipe', () => {
  const fake = () => {
    const handlers: Array<(e: Error) => void> = []
    const stream = { on: (_: 'error', fn: (e: Error) => void) => void handlers.push(fn) }
    const exits: number[] = []
    return { handlers, exits, proc: { stdout: stream, stderr: stream, exit: (c: number) => void exits.push(c) } }
  }
  const epipe = Object.assign(new Error('EPIPE: broken pipe, write'), { code: 'EPIPE' })

  test('EPIPE on a stream event exits quietly', () => {
    const f = fake()
    quietBrokenPipe(['job', 'status'], f.proc)
    f.handlers[0]!(epipe)
    expect(f.exits).toEqual([141])
  })
  test('any other stream error is thrown again, not swallowed', () => {
    const f = fake()
    quietBrokenPipe(['job', 'status'], f.proc)
    const other = Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    expect(() => f.handlers[0]!(other)).toThrow('disk full')
    expect(f.exits).toEqual([])
  })
  test('only a synchronous EPIPE ends quietly', () => {
    quietBrokenPipe(['job', 'status'], fake().proc)
    expect(endsQuietly(epipe)).toBe(true)
    expect(endsQuietly(new Error('boom'))).toBe(false)
    expect(isBrokenPipe(null)).toBe(false)
  })
  test('commands that keep running are left untouched', () => {
    for (const argv of [['dashboard'], ['internal', 'daemon'], ['logs', 'helperbot'], ['agent', 'run', 'helperbot'], ['run', 'helperbot'], ['launch', 'helperbot'], ['tick'], ['update', '--yes'], ['migrate']]) {
      expect(keepsRunning(argv)).toBe(true)
      const f = fake()
      quietBrokenPipe(argv, f.proc)
      expect(f.handlers).toEqual([])
      expect(endsQuietly(epipe)).toBe(false)
    }
    expect(keepsRunning(['job', 'status', 'j-1'])).toBe(false)
  })
})
