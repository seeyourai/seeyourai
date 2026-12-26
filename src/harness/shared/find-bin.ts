// Where an AI program is on this computer: the search path, then ~/.local/bin.

import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** A test's own stand-in: a program in a temp folder. */
const isStandIn = (path: string): boolean => [tmpdir(), '/tmp', '/private/tmp', '/private/var/folders'].some(d => path.startsWith(d.endsWith('/') ? d : `${d}/`))

/**
 * In a sandboxed test run only a stand-in is found, never the program of whoever runs the tests: with a test's empty home folder it
 * is signed out, and Antigravity then opens a Google sign-in page in their browser on every run.
 */
export function findHarnessBin(bin: string, pathEnv: string | undefined = process.env.PATH, userHome: string = homedir()): string | null {
  const found = Bun.which(bin, { PATH: [pathEnv, join(userHome, '.local', 'bin')].filter(Boolean).join(':') })
  return found && process.env.SEEYOURAI_TEST_SANDBOX === '1' && !isStandIn(found) ? null : found
}
