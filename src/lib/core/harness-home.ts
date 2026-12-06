import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Where the harness keeps its files when nobody said otherwise: ~/.seeyourai.
 * Under the test sandbox (tests/preload.ts) it is the run's temp folder, so a test
 * that forgets to pass a home writes there and never into the operator's.
 */
export function defaultHarnessHome(underTest: boolean = underTestRunner()): string {
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') {
    const home = process.env.SEEYOURAI_TEST_HOME
    if (!home) throw new Error('test sandbox: SEEYOURAI_TEST_HOME is not set (tests/preload.ts sets it)')
    return home
  }
  if (underTest) throw new Error(REAL_HOME_IN_TESTS)
  return join(homedir(), '.seeyourai')
}

export const REAL_HOME_IN_TESTS = 'tests must not use the real home: run `bun test` from the repository root (tests/preload.ts did not load)'

/**
 * True when this process is `bun test` running a test file. Bun.main is that test file there
 * (verified: NODE_ENV is "test" too, but a shell can set it; Bun.main cannot be set from outside).
 * A shipped binary's Bun.main is its own entry, never a *.test.* file, so this is false for users.
 */
export function underTestRunner(main: string = Bun.main): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(main)
}

/** Claude Code's transcripts. Under the test sandbox an empty place: never the operator's own (gigabytes, and private). */
export function defaultClaudeProjects(underTest: boolean = underTestRunner()): string {
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') return join(defaultHarnessHome(), 'claude-projects')
  if (underTest) throw new Error(REAL_HOME_IN_TESTS)
  return join(homedir(), '.claude', 'projects')
}
