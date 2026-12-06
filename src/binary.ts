// The entry point of a compiled `seeyourai` binary. scripts/build.ts writes a small file that
// embeds the harness's files and calls startBinary with them; the CLI is then the same one
// `bun src/cli.ts` runs. The files are registered before the CLI is loaded, because loading it
// already asks where the harness is (src/cli/context.ts).

import { useEmbeddedAssets, type EmbeddedAssets } from './lib/core/assets.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { botPath } from './lib/bot/config.ts'
import { selfBinDirs } from './lib/system/tool-dirs.ts'

export async function startBinary(embedded: EmbeddedAssets): Promise<void> {
  useEmbeddedAssets(embedded)
  withToolPath(process.env)
  const { run } = await import('./cli.ts')
  await run(process.argv.slice(2))
}

/** What bin/seeyourai does for a checkout, which a binary has no launcher for: launchd, systemd
 *  and cron start it with a PATH that has no Homebrew, so no tmux. What the caller had is kept
 *  for `doctor`. */
export function withToolPath(env: Record<string, string | undefined>): void {
  env.SEEYOURAI_SHELL_PATH = env.PATH ?? ''
  env.PATH = botPath(env.PATH, undefined, selfBinDirs(env.SEEYOURAI_HOME || join(homedir(), '.seeyourai')))
}
