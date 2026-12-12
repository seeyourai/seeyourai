import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

/** What a launcher is given: the program and its arguments, where it starts, and the environment it runs with. */
export type LaunchSpec = { argv: readonly string[]; cwd: string; env: Record<string, string | undefined> }

/** How a job's program is started. Today only a process (its own group, three pipes); other kinds come in later slices. */
export interface Launcher {
  kind: 'process'
  start(spec: LaunchSpec): ChildProcessWithoutNullStreams
}

/** The only launcher for now: a detached child process with piped stdin, stdout and stderr. */
export const processLauncher: Launcher = {
  kind: 'process',
  start: spec => spawn(spec.argv[0]!, spec.argv.slice(1), { cwd: spec.cwd, env: spec.env as NodeJS.ProcessEnv, detached: true, stdio: ['pipe', 'pipe', 'pipe'] }),
}
