// Where an AI program is on this computer: the search path, then ~/.local/bin.

import { homedir } from 'node:os'
import { join } from 'node:path'

export function findHarnessBin(bin: string, pathEnv: string | undefined = process.env.PATH, userHome: string = homedir()): string | null {
  return Bun.which(bin, { PATH: [pathEnv, join(userHome, '.local', 'bin')].filter(Boolean).join(':') })
}
