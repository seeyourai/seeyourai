// Build the buddy SDK and pack it: <out>/seeyourai-buddy-sdk-<version>.tgz.
//
//   bun packages/buddy-sdk/build.ts [--out-dir <dir>] [--dev] [--no-pack] [--version <YYYY.M.N[-beta.K]>]
//
// The same rules as the talk SDK's build (packages/talk-sdk/build.ts): the version is the release
// tag HEAD is exactly on; anything else is a dev build, which needs --dev. The package is staged in
// <out>/stage: package.json (with the version put in) and dist/: one browser-or-anywhere ESM file
// (no dependencies, so nothing is left external), .d.ts files, README.md and build.json (version,
// source hash, release). Nothing is published: an app keeps the tarball in its repo.

import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { isReleaseVersion, repoVersion } from '../../src/lib/core/release-version.ts'
import { BUDDY_SOURCES, sourceHash } from './release.ts'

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
const fail = (msg: string): never => { console.error(`buddy-sdk build: ${msg}`); process.exit(1) }

const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { name: string; version: string }
const sources = sourceHash(ROOT)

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
if (run(['git', 'status', '--porcelain', '--', ...BUDDY_SOURCES]) !== '') why.push(`uncommitted changes to the SDK (${BUDDY_SOURCES.join(', ')})`)
const release = why.length === 0
if (!release && !flag('--dev')) {
  fail(`refusing a dev build: ${why.join('; ')}. A release is a tag on main; or --dev`)
}
const TGZ_NAME = `${pkg.name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`

const STAGE = join(OUT, 'stage')
const DIST = join(STAGE, 'dist')
rmSync(STAGE, { recursive: true, force: true })
mkdirSync(DIST, { recursive: true })
writeFileSync(join(STAGE, 'package.json'), JSON.stringify({ ...pkg, version }, null, 2) + '\n')

// Two entries, split so they share one copy of the standard: index (no dependencies) and three
// (the VRM renderer; three and three-vrm are the app's, left external).
const r = await Bun.build({
  entrypoints: [join(PKG, 'src', 'index.ts'), join(PKG, 'src', 'three.ts')],
  outdir: DIST,
  format: 'esm',
  target: 'browser',
  splitting: true,
  external: ['three', 'three/*', '@pixiv/three-vrm'],
  minify: false, // readable: an app can see what it runs
  naming: { entry: '[name].js', chunk: 'chunks/[name]-[hash].js' },
})
if (!r.success) fail(`build failed:\n${r.logs.map(String).join('\n')}`)
const leaked = readdirSync(DIST, { recursive: true }).map(String).filter(f => f.endsWith('.js'))
  .filter(f => /from\s*["']three["']|WebGLRenderer/.test(readFileSync(join(DIST, f), 'utf8')) && f !== 'three.js')
if (leaked.length) fail(`three reached ${leaked.join(', ')}: only three.js may use it`)

copyFileSync(join(PKG, 'README.md'), join(DIST, 'README.md'))
run([join(ROOT, 'node_modules/.bin/tsc'), '-p', join(PKG, 'tsconfig.build.json'), '--outDir', join(DIST, 'types')])
// The source imports './x.ts'; './x.js' resolves to x.d.ts for every app.
for (const f of readdirSync(join(DIST, 'types'), { recursive: true }).map(String).filter(f => f.endsWith('.d.ts'))) {
  const p = join(DIST, 'types', f)
  writeFileSync(p, readFileSync(p, 'utf8').replace(/(from\s+|import\()(['"])(\.\.?\/[^'"]+?)\.tsx?\2/g, '$1$2$3.js$2'))
}
writeFileSync(join(DIST, 'build.json'), JSON.stringify({ name: pkg.name, version, sources, release }, null, 2) + '\n')

const files = readdirSync(DIST, { recursive: true }).map(String).filter(f => f.includes('.'))
console.log(`built ${pkg.name} ${version} (sources ${sources.slice(0, 12)}${release ? ', a release' : `, NOT a release: ${why.join('; ')}`}): ${files.length} files in ${relative(ROOT, STAGE).startsWith('..') ? STAGE : relative(ROOT, STAGE)}`)
if (!flag('--no-pack')) {
  run(['bun', 'pm', 'pack', '--destination', OUT, '--quiet'], STAGE)
  const tgz = join(OUT, TGZ_NAME)
  console.log(`packed ${tgz}  sha256 ${createHash('sha256').update(readFileSync(tgz)).digest('hex')}`)
}
