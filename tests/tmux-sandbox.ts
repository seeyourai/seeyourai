// Stop a test's private tmux server — and only that one.
//
// Never call `tmux kill-server` bare in a test: without an explicit socket tmux
// uses $TMUX when it is set, which inside a bot session is the live server. `-S`
// beats $TMUX and TMUX_TMPDIR, so this can only reach the socket under sockDir.

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { execCapture } from '../src/lib/system/proc.ts'

export function testSocket(sockDir: string): string {
  return join(sockDir, `tmux-${process.getuid?.() ?? 0}`, 'default')
}

/**
 * The server is not gone when kill-server returns: it first waits for what still runs, and
 * meanwhile closes every new client ("server exited unexpectedly"), so a test that starts a
 * session right after would get none. The socket is removed too: the next tmux finds no
 * server there and starts a new one, while the old one finishes on its own.
 */
export async function killTestServer(sockDir: string | undefined): Promise<void> {
  if (!sockDir) return
  const socket = testSocket(sockDir)
  await execCapture(['tmux', '-S', socket, 'kill-server']).catch(() => {})
  rmSync(socket, { force: true })
}

/** Make sure that the web servers of fixtures/fake-claude.ts (its mcp.pids) are gone. */
export async function stopServers(pids: string): Promise<void> {
  for (const pid of existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean) : []) {
    for (let i = 0; ; i++) {
      const { stdout } = await execCapture(['ps', '-o', 'command=', '-p', pid])
      if (!stdout.includes('channels/web/server.ts')) break
      if (i === 100) throw new Error(`the test's web server ${pid} does not stop`)
      if (i === 40) process.kill(Number(pid), 'SIGTERM')
      if (i === 70) process.kill(Number(pid), 'SIGKILL')
      await Bun.sleep(50)
    }
  }
}

/**
 * Wait until a program in a pane of the test's server runs `tmux wait-for -S <channel>`: a
 * signal from the program itself, where a sleep would guess how long it takes. tmux keeps a
 * signal that nobody waited for yet, so it may come before the wait does, but only ONE: a
 * second signal on the same channel before anybody waits takes the first back
 * (cmd-wait-for.c). So signal each channel once.
 */
export async function paneSignal(channel: string, ms = 10_000): Promise<void> {
  const r = await execCapture(['tmux', 'wait-for', channel], { timeoutMs: ms })
  if (r.code !== 0) throw new Error(`no "${channel}" from the pane within ${ms}ms: ${r.stderr}`)
}

/** The channel that says line `n` of `file` is written: one per line, so no two signals share one. */
const lineChannel = (file: string, channel: string, n: number | string) => `${channel}-${Bun.hash(file).toString(36)}-${n}`

/**
 * Shell, for a program that has just appended a line to `file`: signals that line's own
 * channel, numbered by the lines in the file now. For one writer at a time.
 */
export const signalWritten = (file: string, channel: string) =>
  `tmux wait-for -S ${lineChannel(file, channel, `$(( $(wc -l < '${file}') ))`)}`

/**
 * Look at `file` until `done` holds: for a program that appends lines to it, each followed by
 * `signalWritten`. After a look that saw n whole lines it waits for the signal of line n + 1,
 * which comes after that line is written, and is kept if it comes before the wait.
 */
export async function untilWritten(file: string, channel: string, done: (text: string) => boolean): Promise<string> {
  for (;;) {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (done(text)) return text
    await paneSignal(lineChannel(file, channel, text.split('\n').length))
  }
}

/** A shell loop for a pane: each line of its input appended to `file`, then signalled (`signalWritten`). */
export const writeDownLines = (file: string, channel: string) =>
  `while IFS= read -r l; do printf '%s\\n' "$l" >> '${file}'; ${signalWritten(file, channel)}; done`
