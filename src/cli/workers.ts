// `seeyourai worker` and `seeyourai job`: worker computers and the one-off jobs they run
// (docs/WORKERS.md). Neither starts or restarts the dashboard service: `worker` edits files or
// talks to another computer, and `job` talks only to this home's own running daemon.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { localTailnet } from '../lib/access/host-credential.ts'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { runJobCli } from '../commands/job-cli.ts'
import { runWorkerCli } from '../commands/worker-cli.ts'
import { DAEMON_PORT, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

/** Bots' folders this computer has, under this home and the default one: a job may not read them, and cleanup never touches them. */
async function botDirsHere(): Promise<string[]> {
  const homes = [...new Set([SEEYOURAI_HOME, join(homedir(), '.seeyourai')])]
  const dirs: string[] = []
  for (const h of homes) for (const r of await botRefs({ seeyouraiHome: h, includeDeclared: true }).catch(() => [])) dirs.push(r.dir)
  return [...new Set(dirs)]
}

const worker: Command = {
  name: 'worker',
  startsDaemon: false,
  help: [
    '  seeyourai worker invite NAME          one-time code for another of your computers to become a worker (needs: auth require on)',
    '  seeyourai worker list | revoke NAME   the workers of this computer / stop one taking jobs from here',
    '  seeyourai worker join ADDRESS --code CODE   on the worker computer: accept jobs from that primary',
    '  seeyourai worker run | leave          on the worker computer: take jobs, one at a time / forget the primary',
  ],
  run: async args => {
    const controller = new AbortController()
    if (args[0] === 'run') for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => controller.abort())
    const claude = Bun.which('claude')
    const code = await runWorkerCli(args, {
      home: SEEYOURAI_HOME,
      tailnet: localTailnet,
      write: s => process.stdout.write(s),
      run: args[0] === 'run' ? {
        claudeBin: claude ?? 'claude',
        env: process.env,
        userHome: homedir(),
        botDirs: await botDirsHere(),
        signal: controller.signal,
        log: l => process.stderr.write(`worker: ${l}\n`),
        onState: s => process.stderr.write(`worker: job ${s.job} ${s.state}${s.detail ? ` (${s.detail})` : ''}\n`),
      } : undefined,
    })
    if (code) process.exitCode = code
  },
}

const job: Command = {
  name: 'job',
  startsDaemon: false,
  help: [
    '  seeyourai job run --on WORKER [--card ID] [--timeout 30m] [--detach] "PROMPT"   a one-off job on a worker; prints its output',
    '  seeyourai job logs ID [--follow] | status ID | cancel ID | list [--card ID]   follow, check, stop or list jobs',
  ],
  run: async args => {
    const code = await runJobCli(args, { home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
    if (code) process.exitCode = code
  },
}

export const workerCommands: readonly Command[] = [worker, job]
