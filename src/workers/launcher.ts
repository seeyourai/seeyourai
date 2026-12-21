import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { niceArgv } from './job-priority.ts'
import { AGENT_NAME_OK, INSTANCE_ID_RE, instanceCommand, instanceEnvFile, instanceSession } from './instance.ts'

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
  // At nice 10 (job-priority.ts): `nice` execs the program, so its pid and process group are the job's.
  start: spec => {
    const argv = niceArgv(spec.argv)
    return spawn(argv[0]!, argv.slice(1), { cwd: spec.cwd, env: spec.env as NodeJS.ProcessEnv, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  },
}

// ---- The tmux launcher (clones on job rails, slice 3). Nothing uses it yet. ----

/** The few tmux calls the launcher needs: the `InstanceTmux` of instances/instances.ts, or a fake of it. */
export interface LauncherTmux {
  has(session: string): Promise<boolean>
  start(session: string, o: { cwd: string; command: string[] }): Promise<boolean>
  kill(session: string): Promise<boolean>
}

export type TmuxLaunchSpec = {
  agent: string
  /** The clone's id, `i-` and eight hex digits. */
  id: string
  argv: readonly string[]
  cwd: string
  /** Everything the program may know. It goes in a 0600 file the program's own shell sources and deletes, never in argv. */
  env: Record<string, string>
  /** A private folder for the env file (the run folder). */
  dir: string
}

/** How a job's program is started in its own tmux session. Completion is not the exit of a process: see `tmuxCompletion`. */
export interface TmuxLauncher {
  kind: 'tmux'
  start(spec: TmuxLaunchSpec): Promise<{ ok: true; session: string; command: string[] } | { ok: false; error: string }>
  /** Kill the session (end or cancel). */
  stop(session: string): Promise<boolean>
}

/** Starts the program in a session named `<agent>--<id>`: an empty environment, a self-removing 0600 env file, no secret in argv. */
export function createTmuxLauncher(tmux: LauncherTmux): TmuxLauncher {
  return {
    kind: 'tmux',
    async start(spec) {
      if (!INSTANCE_ID_RE.test(spec.id)) return { ok: false, error: `not a clone id: ${spec.id}` }
      if (!AGENT_NAME_OK(spec.agent)) return { ok: false, error: `agent name ${spec.agent} could be mistaken for a clone session` }
      if (spec.argv.length === 0) return { ok: false, error: 'no program to start' }
      const session = instanceSession(spec.agent, spec.id)
      if (await tmux.has(session)) return { ok: false, error: `tmux session ${session} already exists` }
      const envFile = join(spec.dir, `${spec.id}.env`)
      await writeFile(envFile, instanceEnvFile(spec.env), { mode: 0o600 })
      const command = instanceCommand([...spec.argv], envFile)
      const ok = await tmux.start(session, { cwd: spec.cwd, command })
      // The shell has read and removed it by the time start returns; a failed start never will.
      if (!ok) await rm(envFile, { force: true })
      return ok ? { ok: true, session, command } : { ok: false, error: `could not start tmux session ${session} (is tmux installed?)` }
    },
    stop: session => tmux.kill(session),
  }
}

/** Why a tmux run is over. A wrapper process exiting is none of these: the session itself is what counts. */
export type TmuxCompletion =
  | { kind: 'done' }
  | { kind: 'ended'; by: 'end' | 'cancel' }
  | { kind: 'session-gone' }

/** What the runner knows on a tick: whether the `done` call came, whether end or cancel was asked, and whether the session is still up. */
export type TmuxRunState = { doneCalled: boolean; endRequested?: 'end' | 'cancel'; sessionUp: boolean }

/** The completion of a tmux run, or null while it goes on. The done call wins over an end, and an end over a lost session. */
export function tmuxCompletion(s: TmuxRunState): TmuxCompletion | null {
  if (s.doneCalled) return { kind: 'done' }
  if (s.endRequested) return { kind: 'ended', by: s.endRequested }
  if (!s.sessionUp) return { kind: 'session-gone' }
  return null
}
