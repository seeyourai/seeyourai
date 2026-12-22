// Where Tailscale's command is. On a Mac the app comes without a `tailscale` command on PATH until its owner installs
// one, and the app's own program is that command: so a Mac with only the app is a Mac with Tailscale.
//
//   const ts = tailscaleCommand()          // null: Tailscale is not on this computer
//   await execCapture([...ts, 'status', '--json'])

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const IN_APP = 'Applications/Tailscale.app/Contents/MacOS/Tailscale'

export interface TailscaleWhere {
  platform?: NodeJS.Platform
  path?: string
  home?: string
  exists?: (file: string) => boolean
  /** Look for the app (default: not in the test suite, which must never ask the real Tailscale). */
  app?: boolean
}

/** The words that start it, for the arguments to follow. */
export function tailscaleCommand(o: TailscaleWhere = {}): string[] | null {
  const onPath = Bun.which('tailscale', { PATH: o.path ?? process.env.PATH ?? '' })
  if (onPath) return [onPath]
  if ((o.platform ?? process.platform) !== 'darwin' || !(o.app ?? !process.env.SEEYOURAI_TEST_SANDBOX)) return null
  const app = [join('/', IN_APP), join(o.home ?? homedir(), IN_APP)].find(o.exists ?? existsSync)
  // Started by a background service, that program opens its window instead of answering, unless told it is the command.
  return app ? ['/usr/bin/env', 'TAILSCALE_BE_CLI=1', app] : null
}
