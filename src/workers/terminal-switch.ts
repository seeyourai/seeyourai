// The worker's own say over the owner's terminal (docs/WORKERS.md#a-terminal-on-a-worker): `seeyourai worker terminal on|off`.
// It is this computer's, and the primary cannot change it: off means refused here, whatever the primary sends.

import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { globalConfigPath } from '../lib/core/global-config.ts'

/** In <home>/config: `on` or `off`. Absent = `default`: only while the primary's owner marks this computer trusted. */
export const WORKER_TERMINAL_KEY = 'WORKER_TERMINAL'
export type TerminalSwitch = 'on' | 'off' | 'default'

/** As the person here set it. A file that cannot be read, or a word it does not know, is off: it cannot be said that it is on. */
export function terminalSwitch(home: string): TerminalSwitch {
  try {
    const p = globalConfigPath(home)
    if (!existsSync(p)) return 'default'
    const v = parseEnvFile(readFileSync(p, 'utf8'))[WORKER_TERMINAL_KEY]?.trim().toLowerCase()
    return v === undefined || v === '' ? 'default' : v === 'on' ? 'on' : 'off'
  } catch { return 'off' }
}

export async function setTerminalSwitch(home: string, to: 'on' | 'off'): Promise<void> {
  const p = globalConfigPath(home)
  // A file that is there and cannot be read is not written over: it holds other settings.
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFileAtomic(p, setLiveEnvLine(text, WORKER_TERMINAL_KEY, to), { mode: 0o600 })
  await chmod(p, 0o600).catch(() => {})
}

/** May a terminal open here now? `trusted`: what the primary's signed order says of this computer. */
export const switchAllows = (s: TerminalSwitch, trusted: boolean): true | 'terminal_off' | 'terminal_untrusted' =>
  s === 'off' ? 'terminal_off' : s === 'on' || trusted ? true : 'terminal_untrusted'
