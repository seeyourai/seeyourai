// The install pointer: one small JSON file per user, in a fixed place that does not depend on any
// install's home folder, saying where each install of this program on the computer is. The Buzz
// plugin (added from a git source, so it cannot carry a local path) reads it to find the command to
// run (lib/buzz/plugin-manifest.ts).
//
//   macOS   ~/Library/Application Support/<pointerDir>/installs.json
//   Linux   $XDG_CONFIG_HOME/<pointerDir>/installs.json (else ~/.config/...)
//
// A list keyed by home, so several installs on one computer work. Written when the daemon starts
// (an update restarts it); entries whose home is gone are dropped. The file is laid out one key per
// line, in a fixed order, because the plugin's launcher reads it with sh and awk.

import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from './atomic-write.ts'
import { PRODUCT } from './product.ts'

export interface InstallEntry {
  /** The install's home folder (SEEYOURAI_HOME): the key. */
  home: string
  /** The command to run (an absolute path). */
  binary: string
  /** The dashboard's address. */
  dashboard: string
  version: string
  /** When the daemon last started (ISO). The newest wins when nothing says which. */
  startedAt: string
}

export function installPointerPath(o: { platform?: string; env?: Record<string, string | undefined>; home?: string } = {}): string {
  const platform = o.platform ?? process.platform
  const env = o.env ?? process.env
  const home = o.home ?? homedir()
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', PRODUCT.pointerDir, 'installs.json')
  const xdg = env.XDG_CONFIG_HOME?.trim()
  return join(xdg && xdg.startsWith('/') ? xdg : join(home, '.config'), PRODUCT.pointerDir, 'installs.json')
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** What the file holds, as entries; anything malformed is dropped, never an error. */
export function parseInstalls(text: string): InstallEntry[] {
  try {
    const list = (JSON.parse(text) as { installs?: unknown })?.installs
    if (!Array.isArray(list)) return []
    const out: InstallEntry[] = []
    for (const e of list) {
      const home = str(e?.home)
      const binary = str(e?.binary)
      if (home && binary) out.push({ home, binary, dashboard: str(e.dashboard), version: str(e.version), startedAt: str(e.startedAt) })
    }
    return out
  } catch {
    return []
  }
}

/** The file's text. Key order is part of the format (the launcher reads it line by line). */
export function formatInstalls(entries: readonly InstallEntry[]): string {
  const installs = entries.map(e => ({ home: e.home, binary: e.binary, dashboard: e.dashboard, version: e.version, startedAt: e.startedAt }))
  return `${JSON.stringify({ installs }, null, 2)}\n`
}

export const readInstalls = async (file = installPointerPath()): Promise<InstallEntry[]> => parseInstalls(await readFile(file, 'utf8').catch(() => ''))

/**
 * Records this install (replacing its entry, by home), drops entries whose home folder is gone, and
 * writes the file atomically. Returns what it wrote. `exists` is for tests.
 */
export async function writeInstallPointer(entry: InstallEntry, o: { file?: string; exists?: (p: string) => boolean } = {}): Promise<InstallEntry[]> {
  const file = o.file ?? installPointerPath()
  const exists = o.exists ?? existsSync
  const kept = (await readInstalls(file)).filter(e => e.home !== entry.home && exists(e.home))
  const all = [...kept, entry]
  await mkdir(dirname(file), { recursive: true })
  await writeFileAtomic(file, formatInstalls(all), { mode: 0o644 })
  return all
}
