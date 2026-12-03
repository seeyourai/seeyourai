// The directory that holds VERSION and the harness's .agents/skills. SEEYOURAI_ROOT wins.
//   - bun runtime: walk up from cli.ts.
//   - compiled binary with its files built in (scripts/build.ts): the folder they are written
//     out to (src/lib/core/assets.ts).
//   - any other compiled binary: import.meta.url is a virtual `/$bunfs/...` path, so walk up
//     from the REAL executable, which then has to sit inside a checkout.

import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expandTilde } from './paths.ts'

/** Bun stamps compiled-binary module paths under this virtual root. */
const BUNFS_MARKER = '/$bunfs'

/** Walk up from `startDir` (inclusive) for a directory containing a VERSION
 *  file. Returns that directory, or null if none is found within `maxDepth`. */
export async function findHarnessRootFrom(startDir: string, maxDepth = 8): Promise<string | null> {
  let dir = startDir
  for (let i = 0; i < maxDepth; i++) {
    if (await Bun.file(join(dir, 'VERSION')).exists()) return dir
    const parent = dirname(dir)
    if (parent === dir) break // reached filesystem root
    dir = parent
  }
  return null
}

export interface HarnessRootOpts {
  /** fileURLToPath(import.meta.url): the real cli.ts in dev, a `/$bunfs/…` path when compiled. */
  scriptPath: string
  /** process.execPath: the bun binary in dev, the compiled binary itself when compiled. */
  execPath: string
  env?: NodeJS.ProcessEnv
  /** A compiled binary's own files, written out: the folder they are in. */
  runtime?: () => string
}

export function isCompiledPath(scriptPath: string): boolean {
  return scriptPath.startsWith(BUNFS_MARKER)
}

export async function resolveHarnessRoot(opts: HarnessRootOpts): Promise<string> {
  const env = opts.env ?? process.env
  if (env.SEEYOURAI_ROOT) return expandTilde(env.SEEYOURAI_ROOT)
  if (opts.runtime && isCompiledPath(opts.scriptPath)) return opts.runtime()

  // Compiled binaries have no assets beside their virtual script path — resolve
  // from the real executable (installed inside the asset tree). In dev, resolve
  // from the on-disk script.
  const start = isCompiledPath(opts.scriptPath)
    ? dirname(await realpath(opts.execPath).catch(() => opts.execPath))
    : dirname(opts.scriptPath)

  const found = await findHarnessRootFrom(start)
  if (found) return found

  // Last resort (source layout: …/src/cli.ts → the checkout above src/).
  return dirname(dirname(opts.scriptPath))
}
