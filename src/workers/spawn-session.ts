// Spawn a Claude Code session in a detached tmux, wired for remote control. Without
// --channels and --chrome: it is a remote-control worker for the Claude Code app only.

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { hasSession, newSession, tmuxAvailable } from '../lib/system/tmux.ts'
import { machineHostname } from '../lib/core/machine-hostname.ts'

export interface SpawnSessionOpts {
  projectsDir?: string
}

export interface SpawnSessionResult {
  sessionName: string
  alreadyRunning: boolean
}

export async function spawnSession(
  dirArg: string,
  prompt: string | undefined,
  opts: SpawnSessionOpts,
  log: (msg: string) => void,
): Promise<SpawnSessionResult> {
  const projectsDir = opts.projectsDir ?? process.env.PROJECTS_DIR ?? join(homedir(), 'Development')
  const dir = isAbsolute(dirArg) ? dirArg : join(projectsDir, dirArg)

  try {
    const st = await stat(dir)
    if (!st.isDirectory()) throw new Error()
  } catch {
    throw new Error(`spawn-session: directory not found: ${dir}`)
  }

  if (!tmuxAvailable()) {
    throw new Error('spawn-session: tmux not found on PATH')
  }

  // machineHostname() is in config.ts; the cleanup is the same as config.ts's own.
  const machine = (await machineHostname()).toLowerCase().replace(/\.$/, '')
  const dirName = basename(dir)
  // "<bot>-on-<machine>": the bot is what you scan for in the remote-control session list.
  const sessionName = `${dirName}-on-${machine}`

  if (await hasSession(sessionName)) {
    log(`spawn-session: already running: ${sessionName} (attach: tmux attach -t ${sessionName})`)
    return { sessionName, alreadyRunning: true }
  }

  const claudeArgs = [
    'claude',
    '--permission-mode',
    'auto',
    '--remote-control',
    '--remote-control-session-name-prefix',
    sessionName,
    '-n',
    sessionName,
    ...(prompt ? [prompt] : []),
  ]

  // tmux gets an argv, not a shell string, so any prompt reaches `claude` unquoted.
  await newSession(sessionName, { cwd: dir, command: claudeArgs })

  log(`spawned: ${sessionName}`)
  log(`  dir:    ${dir}`)
  log(`  attach: tmux attach -t ${sessionName}`)
  if (prompt) log(`  prompt: ${prompt}`)

  return { sessionName, alreadyRunning: false }
}
