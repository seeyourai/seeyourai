import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'

/** Add the exact workspace to agy's global settings before its first launch. */
export async function trustAgyWorkspace(home: string, dir: string): Promise<void> {
  const workspace = await realpath(dir)
  const userHome = await realpath(home)
  if (workspace === sep || workspace === userHome || userHome.startsWith(workspace + sep)) {
    throw new Error('Choose an agent folder that does not contain your home folder.')
  }

  const path = join(home, '.gemini', 'antigravity-cli', 'settings.json')
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await withMachineLock(join(dirname(path), '.seeyourai-trust.lock'), async () => {
    const info = await lstat(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return null
    })
    if (info && !info.isFile()) throw new Error('Antigravity settings.json is not a regular file.')
    const source = info ? await readFile(path, 'utf8') : '{}'
    let settings: Record<string, unknown>
    try {
      settings = JSON.parse(source)
    } catch {
      throw new Error('Antigravity settings.json contains invalid JSON.')
    }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new Error('Antigravity settings.json must contain a JSON object.')
    }
    const entries = settings.trustedWorkspaces === undefined ? [] : settings.trustedWorkspaces
    if (!Array.isArray(entries) || entries.some(entry => typeof entry !== 'string')) {
      throw new Error('Antigravity settings.json has an invalid trustedWorkspaces list.')
    }
    if (entries.includes(workspace)) return
    settings.trustedWorkspaces = [...entries, workspace]
    await writeFileAtomic(path, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
  })
}
