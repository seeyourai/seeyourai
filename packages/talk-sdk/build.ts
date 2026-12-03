// Build the talk SDK and pack it: <out>/seeyourai-talk-sdk-<version>.tgz.
//
//   bun packages/talk-sdk/build.ts [--out-dir <dir>] [--dev] [--no-pack] [--version <YYYY.M.N[-beta.K]>]
//
// <out> is packages/talk-sdk/out unless --out-dir says otherwise (tests build into a temp dir,
// never over a real tarball). The package is staged in <out>/stage: package.json (with the
// version put in) and dist/, made from packages/talk-sdk/src and the few shared files release.ts
// lists: ESM for the browser (core, ui; React left to the app) and for Node
// (server, the `talk-sdk` command), .d.ts files, ui.css, README.md and build.json (version,
// source hash, release). Nothing is published: the tarball is handed to an app, which keeps it in
// its repo (docs/talk-sdk.md).
//
// The version is the release tag HEAD is exactly on (`v2026.12.1` -> 2026.12.1; release.ts).
// A build is a RELEASE when HEAD is on a release tag and the SDK's files have no uncommitted
// changes. Anything else is a dev build (`<last tag>-dev+<sha>`): it refuses to make one unless
// --dev, and an app's `talk-sdk check` refuses to run one. --version names the version instead
// of the tag (a dev build: no tag says so). No commit or time goes in: the same sources at the
// same version are the same bytes at any commit.

import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { isReleaseVersion, repoVersion } from '../../src/lib/core/release-version.ts'
import { SDK_SOURCES, sourceHash } from './release.ts'

const PKG = import.meta.dir
const ROOT = join(PKG, '..', '..')

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const outAt = argv.indexOf('--out-dir')
const OUT = outAt >= 0 && argv[outAt + 1] ? resolve(argv[outAt + 1]!) : join(PKG, 'out')
const run = (cmd: string[], cwd = ROOT) => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`${cmd.join(' ')} failed:\n${r.stdout.toString()}${r.stderr.toString()}`)
  return r.stdout.toString().trim()
}
const fail = (msg: string): never => { console.error(`talk-sdk build: ${msg}`); process.exit(1) }

const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { name: string; version: string }
const sources = sourceHash(ROOT)

// The version, and whether this is a release.
const repo = repoVersion(ROOT)
if (repo.malformed.length) {
  fail(`HEAD is tagged ${repo.malformed.join(', ')}, which is not a release tag (vYYYY.M.N or vYYYY.M.N-beta.K): fix the tag`)
}
const verAt = argv.indexOf('--version')
const override = verAt >= 0 ? argv[verAt + 1] ?? fail('--version needs a version (YYYY.M.N or YYYY.M.N-beta.K)') : null
if (override !== null && !isReleaseVersion(override)) fail(`--version ${override} is not YYYY.M.N or YYYY.M.N-beta.K`)
const version = override ?? repo.version
const why: string[] = []
if (override !== null) why.push(`--version ${override} is not a release tag at HEAD`)
else if (!repo.release) why.push(`HEAD is not on a release tag (vYYYY.M.N), so this is ${version}`)
if (run(['git', 'status', '--porcelain', '--', ...SDK_SOURCES]) !== '') why.push(`uncommitted changes to the SDK (${SDK_SOURCES.join(', ')})`)
const release = why.length === 0
if (!release && !flag('--dev')) {
  fail(`refusing a dev build: ${why.join('; ')}. A release is a tag on main (release.ts); or --dev (an app's check will refuse it)`)
}
const TGZ_NAME = `${pkg.name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`

/** Stage the package in <out>/stage and (unless `pack` is false) pack it into <out>. */
async function make(out: string, pack: boolean): Promise<{ stage: string; tgz: string | null; sha: string | null }> {
  const STAGE = join(out, 'stage')
  const DIST = join(STAGE, 'dist')
  rmSync(STAGE, { recursive: true, force: true })
  mkdirSync(DIST, { recursive: true })
  writeFileSync(join(STAGE, 'package.json'), JSON.stringify({ ...pkg, version }, null, 2) + '\n')

  const common = {
    outdir: DIST,
    format: 'esm' as const,
    splitting: true,
    minify: false, // readable: an app can see what it runs
    define: {
      __TALK_SDK_VERSION__: JSON.stringify(version),
      __TALK_SDK_SOURCES__: JSON.stringify(release ? sources : `${sources}+dev`),
      'process.env.NODE_ENV': '"production"',
    },
    naming: { entry: '[name].js', chunk: 'chunks/[name]-[hash].js' },
  }
  for (const b of [
    { entrypoints: ['core.ts', 'ui.ts'], target: 'browser' as const, external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
    { entrypoints: ['server.ts', 'cli.ts'], target: 'node' as const, external: [] },
  ]) {
    const r = await Bun.build({ ...common, ...b, entrypoints: b.entrypoints.map(e => join(PKG, 'src', e)) })
    if (!r.success) throw new Error(`build failed:\n${r.logs.map(String).join('\n')}`)
  }
  const devRuntime = readdirSync(DIST, { recursive: true }).map(String).filter(f => f.endsWith('.js'))
    .filter(f => readFileSync(join(DIST, f), 'utf8').includes('jsx-dev-runtime'))
  if (devRuntime.length) throw new Error(`React's development runtime is in ${devRuntime.join(', ')}`)

  copyFileSync(join(ROOT, 'packages/talk-sdk/src/react/ui.css'), join(DIST, 'ui.css'))
  copyFileSync(join(ROOT, 'docs/talk-sdk.md'), join(DIST, 'README.md'))
  run([join(ROOT, 'node_modules/.bin/tsc'), '-p', join(PKG, 'tsconfig.build.json'), '--outDir', join(DIST, 'types')])
  // The source imports './x.ts'; a .d.ts that says so only resolves for an app that allows .ts
  // imports. './x.js' resolves to x.d.ts for every app.
  for (const f of readdirSync(join(DIST, 'types'), { recursive: true }).map(String).filter(f => f.endsWith('.d.ts'))) {
    const p = join(DIST, 'types', f)
    writeFileSync(p, readFileSync(p, 'utf8').replace(/(from\s+|import\()(['"])(\.\.?\/[^'"]+?)\.tsx?\2/g, '$1$2$3.js$2'))
  }
  writeFileSync(join(DIST, 'build.json'), JSON.stringify({ name: pkg.name, version, sources, release }, null, 2) + '\n')
  if (!pack) return { stage: STAGE, tgz: null, sha: null }
  run(['bun', 'pm', 'pack', '--destination', out, '--quiet'], STAGE)
  const tgz = join(out, TGZ_NAME)
  return { stage: STAGE, tgz, sha: createHash('sha256').update(readFileSync(tgz)).digest('hex') }
}

const { stage, tgz, sha } = await make(OUT, !flag('--no-pack'))
const files = readdirSync(join(stage, 'dist'), { recursive: true }).map(String).filter(f => f.includes('.'))
console.log(`built ${pkg.name} ${version} (sources ${sources.slice(0, 12)}${release ? ', a release' : `, NOT a release: ${why.join('; ')}`}): ${files.length} files in ${relative(ROOT, stage).startsWith('..') ? stage : relative(ROOT, stage)}`)
if (tgz) console.log(`packed ${tgz}  sha256 ${sha}`)
