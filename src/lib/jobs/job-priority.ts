// How a job shares the computer: its whole process tree starts at nice 10, so the owner's own apps
// go first when they use it. `nice` runs the program by exec, so the process keeps its pid and its
// process group: how a job is found, signalled and killed does not change, and the sandbox command
// line (sandbox-exec or bwrap, with its profile) is untouched, only started by `nice`.
// Agents' own sessions and the dashboard do not come through here and stay at normal priority.

import { existsSync } from 'node:fs'

export const JOB_NICE = 10

const NICE_PATHS = ['/usr/bin/nice', '/bin/nice']

/** The `nice` program, or null when this computer has none. */
export function findNice(exists: (path: string) => boolean = existsSync): string | null {
  return NICE_PATHS.find(exists) ?? null
}

/** `argv` started at nice 10; unchanged where `nice` is missing, or on a platform that has none (Windows). */
export function niceArgv(argv: readonly string[], o: { nice?: string | null; platform?: NodeJS.Platform } = {}): string[] {
  const platform = o.platform ?? process.platform
  const nice = o.nice !== undefined ? o.nice : platform === 'win32' ? null : findNice()
  return nice ? [nice, '-n', String(JOB_NICE), ...argv] : [...argv]
}
