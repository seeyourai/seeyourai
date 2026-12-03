// Stop a test's private tmux server — and only that one.
//
// Never call `tmux kill-server` bare in a test: without an explicit socket tmux
// uses $TMUX when it is set, which inside a bot session is the live server. `-S`
// beats $TMUX and TMUX_TMPDIR, so this can only reach the socket under sockDir.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execCapture } from '../src/lib/system/proc.ts'

export function testSocket(sockDir: string): string {
  return join(sockDir, `tmux-${process.getuid?.() ?? 0}`, 'default')
}

export async function killTestServer(sockDir: string | undefined): Promise<void> {
  if (!sockDir) return
  await execCapture(['tmux', '-S', testSocket(sockDir), 'kill-server']).catch(() => {})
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
