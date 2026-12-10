// How bun runs the CLI from a checkout without trusting the folder it is started in.
// Bun reads `bunfig.toml` (its `preload` runs code) and `.env` from the CURRENT folder, so a
// checkout run inside a cloned repo or a job's folder would run that folder's code. The binary
// has the same switches off at build time (scripts/build.ts).
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** bun's own flags for running `<harnessDir>/src/cli.ts`: no `.env` from the cwd, the checkout's own bunfig (or an empty one). */
export function bunSafeFlags(harnessDir: string): string[] {
  const own = join(harnessDir, 'bunfig.toml')
  return ['--no-env-file', `--config=${existsSync(own) ? own : '/dev/null'}`]
}

/** `[bun, …flags, <harnessDir>/src/cli.ts]` */
export function devCliRun(bun: string, harnessDir: string): string[] {
  return [bun, ...bunSafeFlags(harnessDir), join(harnessDir, 'src', 'cli.ts')]
}
