#!/usr/bin/env bun
// Builds the `seeyourai` binary: one file that needs neither bun nor a checkout.
//
//   bun run build                                     for this machine: dist/seeyourai
//   bun run build --target bun-darwin-arm64           dist/seeyourai-darwin-arm64
//   bun run build --target bun-linux-x64              dist/seeyourai-linux-x64 (cross-compiles)
//   bun run build --target … --outfile PATH --version 2026.12.1
//
// 1. What the dashboard serves built (BUILT in src/commands/ui-built.ts: its JavaScript, the
//    talk page's 3D renderer, the default avatar) is built (a checkout builds each on first request).
// 2. Every file the harness reads at run time (EMBEDDED_PATHS in src/lib/core/assets.ts) and
//    those are embedded with `import … with { type: 'file' }`, from an entry point
//    written to dist/build/entry.ts that hands them to src/binary.ts.
// 3. `bun build --compile` makes the binary, with the CLI and the channel servers
//    (`seeyourai internal channel <name>`) inside.
// The version is the checkout's (src/lib/core/release-version.ts) unless --version says.

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { parseArgs } from '../src/lib/core/args.ts'
import { EMBEDDED_PATHS, type EmbeddedAssets } from '../src/lib/core/assets.ts'
import { repoVersion } from '../src/lib/core/release-version.ts'
import { BUILT } from '../src/commands/ui-built.ts'
import { sourceHash } from '../packages/talk-sdk/release.ts'

const ROOT = join(import.meta.dir, '..')
const WORK = join(ROOT, 'dist', 'build')

/** The files under a repository path, as repository paths, sorted. */
function filesUnder(rel: string): string[] {
  const at = join(ROOT, rel)
  if (!statSync(at).isDirectory()) return [rel]
  return readdirSync(at, { recursive: true, encoding: 'utf8' })
    .map(f => join(rel, f))
    .filter(f => statSync(join(ROOT, f)).isFile() && !f.endsWith('.DS_Store'))
    .sort()
}

/** `seeyourai-darwin-arm64` for `bun-darwin-arm64`; plain `seeyourai` for this machine. */
export const binaryName = (target?: string): string => (target ? `seeyourai-${target.replace(/^bun-/, '')}` : 'seeyourai')

/**
 * The `bun build --compile` argv. A compiled bun binary reads `bunfig.toml` (its `preload` runs code)
 * and `.env` from the folder it is RUN in, so `seeyourai` started in a cloned repo or a job's folder
 * would run that folder's code. These flags switch that off.
 */
export const NO_AUTOLOAD_FLAGS = [
  '--no-compile-autoload-bunfig', '--no-compile-autoload-dotenv',
  '--no-compile-autoload-tsconfig', '--no-compile-autoload-package-json',
] as const

export function compileCommand(bun: string, entry: string, outfile: string, target?: string): string[] {
  return [bun, 'build', '--compile', ...NO_AUTOLOAD_FLAGS, entry, '--outfile', outfile, ...(target ? [`--target=${target}`] : [])]
}

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs(argv, { valueFlags: ['target', 'outfile', 'version'] })
  const target = values.target
  const outfile = values.outfile ?? join(ROOT, 'dist', binaryName(target))
  const version = values.version ?? process.env.SEEYOURAI_BUILD_VERSION ?? repoVersion(ROOT).version

  rmSync(WORK, { recursive: true, force: true })

  // Repository path → where the file is now (what is built is in WORK).
  const files = new Map<string, string>(EMBEDDED_PATHS.flatMap(filesUnder).map(rel => [rel, join(ROOT, rel)]))
  for (const [rel, make] of Object.entries(BUILT)) {
    const out = await make()
    if (!out) throw new Error(`${rel} did not build`)
    mkdirSync(dirname(join(WORK, rel)), { recursive: true })
    writeFileSync(join(WORK, rel), out)
    files.set(rel, join(WORK, rel))
  }

  const hash = createHash('sha256')
  const executable: string[] = []
  for (const [rel, at] of files) {
    hash.update(rel).update('\0').update(readFileSync(at)).update('\0')
    if (statSync(at).mode & 0o111) executable.push(rel)
  }
  let talkSdkSources: string | null = null
  try { talkSdkSources = sourceHash(ROOT) } catch { /* not a git checkout */ }
  const meta: Omit<EmbeddedAssets, 'files'> = { version, build: `${version}-${hash.digest('hex').slice(0, 12)}`, executable, talkSdkSources }

  const spec = (p: string) => {
    const r = relative(WORK, p)
    return JSON.stringify(r.startsWith('.') ? r : `./${r}`)
  }
  const rels = [...files.keys()]
  const entry = [
    '// Written by scripts/build.ts: the entry point of the seeyourai binary. Not edited by hand.',
    `import { startBinary } from ${spec(join(ROOT, 'src', 'binary.ts'))}`,
    ...rels.map((rel, i) => `import f${i} from ${spec(files.get(rel)!)} with { type: 'file' }`),
    '',
    `await startBinary({ ...${JSON.stringify(meta)}, files: {`,
    ...rels.map((rel, i) => `  ${JSON.stringify(rel)}: f${i},`),
    '} })',
    '',
  ].join('\n')
  writeFileSync(join(WORK, 'entry.ts'), entry)

  const cmd = compileCommand(process.execPath, join(WORK, 'entry.ts'), outfile, target)
  const r = Bun.spawnSync(cmd, { cwd: ROOT, stdout: 'inherit', stderr: 'inherit' })
  if (r.exitCode !== 0) throw new Error(`bun build --compile failed (exit ${r.exitCode})`)
  const shown = relative(process.cwd(), outfile)
  process.stdout.write(`built ${shown.startsWith("..") ? outfile : shown}: seeyourai ${version} (${meta.build}), ${files.size} files embedded\n`)
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(e => {
    process.stderr.write(`build: ${e instanceof Error ? e.message : String(e)}\n`)
    process.exit(1)
  })
}
