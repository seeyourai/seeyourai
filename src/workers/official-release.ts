// Importing an official release into a checkout: the pinned fetch into a fresh bare repo, and the arguments of the update that follows.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { REPO, releaseTag } from '../lib/core/binary-install.ts'
import { execCapture } from '../lib/core/proc.ts'
import { latestRelease } from '../update/index.ts'

const officialUrl = `https://github.com/${REPO}.git`

function isolatedGitEnv(env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')))
  return { ...clean, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: dirname(cwd), GIT_NO_REPLACE_OBJECTS: '1' }
}

/** Fetch in a fresh bare repo, then import verified objects without invoking a transport in the checkout. */
export async function fetchOfficialCommit(
  dir: string, tag: string, expected: string, exec = execCapture, env = process.env,
): Promise<void> {
  if (releaseTag(tag) !== tag || !/^[a-f0-9]{40}$/.test(expected)) throw new Error('invalid official release pin')
  const cwd = await mkdtemp(join(tmpdir(), 'sya-release-'))
  try {
    const clean = isolatedGitEnv(env, cwd)
    const run = async (args: string[], where = cwd) => {
      const r = await exec(['git', '-c', 'http.sslVerify=true', ...args], { cwd: where, env: clean, timeoutMs: 120_000 })
      if (r.code !== 0) throw new Error(`could not import official release ${tag} (git ${args[0]})`)
      return r.stdout
    }
    const ref = `refs/tags/${tag}`
    const bundle = join(cwd, 'release.bundle')
    await run(['init', '--bare', '--template=', '.'])
    await run(['fetch', '--quiet', '--no-tags', officialUrl, `${ref}:${ref}`])
    if (await run(['rev-parse', `${ref}^{commit}`]) !== expected) throw new Error('official release changed during the fetch')
    const tagObject = await run(['rev-parse', ref])
    await run(['bundle', 'create', bundle, ref])
    await run(['bundle', 'unbundle', bundle], dir)
    // Keep release detection working without overwriting a conflicting local tag.
    const tagExists = async () => {
      const local = await exec(['git', 'show-ref', '--verify', '--quiet', ref], { cwd: dir, env: clean })
      if (local.code !== 0 && local.code !== 1) throw new Error(`could not check local release tag ${tag}`)
      return local.code === 0
    }
    if (!await tagExists()) {
      try { await run(['update-ref', ref, tagObject, '0'.repeat(40)], dir) }
      catch (e) { if (!await tagExists()) throw e }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

/** Resolve the published release on the worker. Pin the checkout to the official tag's commit. */
export async function officialUpdateArgs(
  binary: boolean, env: NodeJS.ProcessEnv,
  deps: { latest?: typeof latestRelease; exec?: typeof execCapture; version?: string } = {},
): Promise<string[]> {
  // A pinned version (worker auto-update) is checked against the official tags like the newest one.
  const version = deps.version ?? (await (deps.latest ?? latestRelease)({ env })).version
  const tag = version ? releaseTag(version) : null
  if (!tag || tag.includes('-')) throw new Error('could not resolve the newest official release')
  if (binary) return ['--version', tag]
  const exec = deps.exec ?? execCapture
  const ref = `refs/tags/${tag}`
  // Resolve outside any checkout and ignore system, global and injected Git config.
  const cwd = await mkdtemp(join(tmpdir(), 'sya-release-'))
  const result = await exec(['git', '-c', 'http.sslVerify=true', 'ls-remote', officialUrl, ref, `${ref}^{}`], {
    cwd, env: isolatedGitEnv(env, cwd),
    timeoutMs: 30_000,
  }).finally(() => rm(cwd, { recursive: true, force: true }))
  const refs = new Map(result.stdout.split('\n').map(line => {
    const [sha, ref] = line.split('\t')
    return [ref, sha] as const
  }))
  const sha = refs.get(`${ref}^{}`) ?? refs.get(ref)
  if (result.code !== 0 || !sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error(`could not verify official release ${tag}`)
  return ['--version', tag, '--expect', sha]
}
