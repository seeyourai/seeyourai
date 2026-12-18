// Stop the tmux servers that THIS test run started, when it ends or is cut off.
//
// A test points TMUX_TMPDIR at a private folder, and tmux then keeps its server at
// <folder>/tmux-<uid>/default. If the test forgets to stop it (or the run is interrupted), the
// server outlives the run. So every folder the run made (tests/tmp.ts) and the preload's own is
// registered here, and its server is stopped by that exact socket path just before the folder goes.
//
// Safety: only a socket at exactly <registered folder>/tmux-<uid>/default is ever touched, and
// only if it really is a socket (not a link). Never a pattern, never pkill/killall, never the
// default server, never a socket this run did not make.

import { lstatSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const owned = new Set<string>()

/** The socket tmux uses when TMUX_TMPDIR is `dir`. */
export function ownSocket(dir: string): string {
  return join(dir, `tmux-${process.getuid?.() ?? 0}`, 'default')
}

/** Say that this run made `dir`: only then may its server be stopped. */
export function registerOwnDir(dir: string): void {
  owned.add(resolve(dir))
}

/**
 * Stop the server on `socket` (default: the one under `dir`) with `tmux -S <socket> kill-server`.
 * Throws for a folder this run did not make or a socket that is not inside it. Returns whether a
 * server was asked to stop (false: there was no socket).
 */
export function stopOwnServerSync(dir: string, socket: string = ownSocket(dir)): boolean {
  const d = resolve(dir)
  if (!owned.has(d)) throw new Error(`not stopping tmux: ${d} was not made by this run`)
  const s = resolve(socket)
  if (s !== ownSocket(d) || !s.startsWith(d + sep)) throw new Error(`not stopping tmux: ${s} is not the socket inside ${d}`)
  // Not a link itself, and no linked folder above it leads out of this run's own folder (the folder is resolved: Bun cannot resolve a socket's path).
  try { if (!lstatSync(s).isSocket() || realpathSync(dirname(s)) !== dirname(ownSocket(realpathSync(d)))) return false } catch { return false }
  const env = { ...process.env }
  delete env.TMUX
  delete env.TMUX_PANE
  try { Bun.spawnSync(['tmux', '-S', s, 'kill-server'], { env, stdout: 'ignore', stderr: 'ignore', timeout: 5000 }) } catch {}
  return true
}

/** Stop the server of every folder this run registered. */
export function stopAllOwnServers(): void {
  for (const d of owned) try { stopOwnServerSync(d) } catch {}
}
