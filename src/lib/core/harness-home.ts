import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Where the harness keeps its files when nobody said otherwise: ~/.seeyourai.
 * Under the test sandbox (tests/preload.ts) it is the run's temp folder, so a test
 * that forgets to pass a home writes there and never into the operator's.
 */
export function defaultHarnessHome(): string {
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') {
    const home = process.env.SEEYOURAI_TEST_HOME
    if (!home) throw new Error('test sandbox: SEEYOURAI_TEST_HOME is not set (tests/preload.ts sets it)')
    return home
  }
  return join(homedir(), '.seeyourai')
}

/** Claude Code's transcripts. Under the test sandbox an empty place: never the operator's own (gigabytes, and private). */
export function defaultClaudeProjects(): string {
  return process.env.SEEYOURAI_TEST_SANDBOX === '1' ? join(defaultHarnessHome(), 'claude-projects') : join(homedir(), '.claude', 'projects')
}
