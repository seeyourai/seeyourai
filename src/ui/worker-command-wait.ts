// A command to a worker, asked for and waited on, with words for each moment: what a panel shows beside its button.

import { api, type WorkerManageCommand } from './api.ts'
import { COMMAND_TIMEOUT_MS, commandErrorWords, commandWaitWords } from '../workers/view.ts'

/** Throws when the primary refuses it. `ok` false: it failed there, or did not finish in time, and `text` says so. */
export async function runWorkerCommand(worker: string, ask: () => Promise<{ command: WorkerManageCommand; connected?: boolean }>, waiting: (words: string) => void): Promise<{ ok: true } | { ok: false; text: string }> {
  const start = await ask()
  let cmd = start.command
  const say = (connected?: boolean) => waiting(commandWaitWords(cmd.kind, cmd.status, connected, worker))
  say(start.connected)
  const giveUpAt = Date.now() + COMMAND_TIMEOUT_MS + 60_000
  while (cmd.status !== 'done' && cmd.status !== 'failed' && Date.now() < giveUpAt) {
    const r = await api.workerCommand(worker, cmd.id, 15)
    cmd = r.command
    say(r.connected)
  }
  return cmd.status === 'done' ? { ok: true } : { ok: false, text: cmd.status === 'failed' ? commandErrorWords(cmd.error, worker) : `${worker} did not finish in time` }
}
