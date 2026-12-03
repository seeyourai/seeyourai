// The entry point of a compiled `seeyourai` binary. scripts/build.ts writes a small file that
// embeds the harness's files and calls startBinary with them; the CLI is then the same one
// `bun src/cli.ts` runs. The files are registered before the CLI is loaded, because loading it
// already asks where the harness is (src/cli/context.ts).

import { useEmbeddedAssets, type EmbeddedAssets } from './lib/core/assets.ts'

export async function startBinary(embedded: EmbeddedAssets): Promise<void> {
  useEmbeddedAssets(embedded)
  const { run } = await import('./cli.ts')
  await run(process.argv.slice(2))
}
