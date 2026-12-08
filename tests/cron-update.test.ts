import { test, expect, describe, beforeAll, afterAll } from 'bun:test'
import { rm, writeFile, chmod, mkdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cronEnvLines, registerCron, resolveCronPath } from '../src/commands/register-cron.ts'
import { updateVendored } from '../src/commands/update-apply.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { showSuperprojectWorkingTree } from '../src/lib/system/git.ts'
import { mkdtemp } from './tmp'

const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'
// Injected so the assertions are deterministic (real registerCron resolves this
// from `which bun` / `which tmux`).
const CRON_PATH = '/opt/homebrew/bin:/usr/bin:/bin'

async function git(dir: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return execCapture(['git', '-C', dir, ...args])
}

async function initRepoWithCommit(dir: string, opts: { branch?: string } = {}): Promise<void> {
  await mkdir(dir, { recursive: true })
  const branch = opts.branch ?? 'main'
  await git(dir, ['init', '--quiet', `--initial-branch=${branch}`])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  await git(dir, ['config', 'user.name', 'Test'])
  await writeFile(join(dir, 'README.md'), 'init\n')
  await git(dir, ['add', '-A'])
  await git(dir, ['commit', '--quiet', '-m', 'init'])
}

describe('registerCron', () => {
  let binDir: string
  let originalPath: string | undefined

  beforeAll(async () => {
    binDir = await mkdtemp(join(tmpdir(), 'syai-crontab-bin-'))
    const shim = `#!/usr/bin/env bash
set -eu
if [ -n "\${FAKE_CRONTAB_FAIL:-}" ] && [ "\$1" = "$FAKE_CRONTAB_FAIL" ]; then
  echo "crontab: Operation not permitted" >&2
  exit 1
fi
if [ "\${1:-}" = "-l" ]; then
  if [ -f "$FAKE_CRONTAB_STORE" ]; then
    cat "$FAKE_CRONTAB_STORE"
    exit 0
  else
    exit 1
  fi
elif [ "\${1:-}" = "-" ]; then
  cat > "$FAKE_CRONTAB_STORE"
  echo "write" >> "$FAKE_CRONTAB_LOG"
  exit 0
else
  echo "fake crontab: unsupported args: $*" >&2
  exit 2
fi
`
    const shimPath = join(binDir, 'crontab')
    await writeFile(shimPath, shim)
    await chmod(shimPath, 0o755)
    originalPath = process.env.PATH
    process.env.PATH = `${binDir}:${originalPath ?? ''}`
  })

  afterAll(async () => {
    process.env.PATH = originalPath
    await rm(binDir, { recursive: true, force: true })
  })

  async function withStore(fn: (storeFile: string, logFile: string) => Promise<void>): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'syai-crontab-store-'))
    const storeFile = join(dir, 'store')
    const logFile = join(dir, 'writes.log')
    const prevStore = process.env.FAKE_CRONTAB_STORE
    const prevLog = process.env.FAKE_CRONTAB_LOG
    process.env.FAKE_CRONTAB_STORE = storeFile
    process.env.FAKE_CRONTAB_LOG = logFile
    try {
      await fn(storeFile, logFile)
    } finally {
      process.env.FAKE_CRONTAB_STORE = prevStore
      process.env.FAKE_CRONTAB_LOG = prevLog
      await rm(dir, { recursive: true, force: true })
    }
  }

  test('no existing crontab -> block appended', async () => {
    await withStore(async (storeFile) => {
      const result = await registerCron('/opt/harness/bin/seeyourai', { cronPath: CRON_PATH })
      expect(result).toBe('crontab updated (machine tick: /opt/harness/bin/seeyourai tick)')
      const content = await Bun.file(storeFile).text()
      expect(content).toBe(`${BEGIN}\nPATH=${CRON_PATH}\n* * * * * /opt/harness/bin/seeyourai tick\n${END}\n`)
    })
  })

  test('existing unrelated content -> block appended, unrelated lines preserved', async () => {
    await withStore(async (storeFile) => {
      await writeFile(storeFile, '0 3 * * * /usr/bin/backup.sh\n# a comment\n')
      const result = await registerCron('/opt/harness/bin/seeyourai', { cronPath: CRON_PATH })
      expect(result).toBe('crontab updated (machine tick: /opt/harness/bin/seeyourai tick)')
      const content = await Bun.file(storeFile).text()
      expect(content).toBe(
        `0 3 * * * /usr/bin/backup.sh\n# a comment\n${BEGIN}\nPATH=${CRON_PATH}\n* * * * * /opt/harness/bin/seeyourai tick\n${END}\n`,
      )
    })
  })

  test('existing managed block with stale entry -> only ENTRY line changes, rest preserved', async () => {
    await withStore(async (storeFile) => {
      const existing = [
        '0 3 * * * /usr/bin/backup.sh',
        BEGIN,
        '* * * * * /old/path/seeyourai tick',
        END,
        '# trailer comment',
      ].join('\n')
      await writeFile(storeFile, `${existing}\n`)
      const result = await registerCron('/new/path/seeyourai', { cronPath: CRON_PATH })
      expect(result).toBe('crontab updated (machine tick: /new/path/seeyourai tick)')
      const content = await Bun.file(storeFile).text()
      expect(content).toBe(
        [
          '0 3 * * * /usr/bin/backup.sh',
          BEGIN,
          `PATH=${CRON_PATH}`,
          '* * * * * /new/path/seeyourai tick',
          END,
          '# trailer comment',
          '',
        ].join('\n'),
      )
    })
  })

  test('a crontab that cannot be read or written is an error, and nothing is replaced', async () => {
    await withStore(async (storeFile, logFile) => {
      await writeFile(storeFile, '0 3 * * * /usr/bin/backup.sh\n')
      for (const op of ['-l', '-']) {
        process.env.FAKE_CRONTAB_FAIL = op
        try {
          await expect(registerCron('/opt/harness/bin/seeyourai', { cronPath: CRON_PATH })).rejects.toThrow(/Operation not permitted/)
        } finally {
          delete process.env.FAKE_CRONTAB_FAIL
        }
      }
      expect(await Bun.file(storeFile).text()).toBe('0 3 * * * /usr/bin/backup.sh\n')
      expect(await Bun.file(logFile).exists()).toBe(false)
    })
  })

  test('overrides this install runs with go into the block; the defaults do not', () => {
    expect(cronEnvLines({ SEEYOURAI_HOME: '/h/.seeyourai' }, '/h')).toEqual([])
    expect(cronEnvLines({ SEEYOURAI_HOME: '/srv/bh', SEEYOURAI_PORT: '4400' }, '/h')).toEqual(['SEEYOURAI_HOME=/srv/bh', 'SEEYOURAI_PORT=4400'])
  })

  test('resolveCronPath always includes the standard dirs, colon-joined, no dupes', async () => {
    const p = await resolveCronPath()
    const parts = p.split(':')
    expect(parts).toContain('/usr/bin')
    expect(parts).toContain('/bin')
    expect(new Set(parts).size).toBe(parts.length) // no duplicate dirs
  })

  test('identical desired vs existing -> no write performed', async () => {
    await withStore(async (storeFile, logFile) => {
      const desired = [BEGIN, `PATH=${CRON_PATH}`, '* * * * * /opt/harness/bin/seeyourai tick', END].join('\n')
      await writeFile(storeFile, `${desired}\n`)
      const result = await registerCron('/opt/harness/bin/seeyourai', { cronPath: CRON_PATH })
      expect(result).toBe('crontab already current — no write')
      expect(await Bun.file(logFile).exists()).toBe(false)
      const content = await Bun.file(storeFile).text()
      expect(content).toBe(`${desired}\n`)
    })
  })
})

describe('updateVendored', () => {
  let base: string
  let remoteDir: string
  let cloneDir: string
  let logs: string[] = []
  const SUPER = '/bots/repo'
  /** updateVendored's lines, and the ref it reports in the pin instructions. */
  const update = async (dir: string, ref: string | undefined, superproject = SUPER) => {
    logs = await updateVendored(dir, ref, superproject)
    const newRef = /Bump harness to (.+)"$/.exec(logs[logs.length - 1] ?? '')?.[1]
    return { newRef }
  }

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'syai-update-harness-'))
    remoteDir = join(base, 'remote.git')
    cloneDir = join(base, 'harness')

    await mkdir(remoteDir, { recursive: true })
    await git(remoteDir, ['init', '--quiet', '--bare', '--initial-branch=main'])

    await initRepoWithCommit(cloneDir)
    await git(cloneDir, ['remote', 'add', 'origin', remoteDir])
    await git(cloneDir, ['push', '--quiet', '-u', 'origin', 'main'])

    await writeFile(join(cloneDir, 'VERSION'), 'v1\n')
    await git(cloneDir, ['add', '-A'])
    await git(cloneDir, ['commit', '--quiet', '-m', 'v1 release'])
    await git(cloneDir, ['tag', 'v2031.1.1'])

    await writeFile(join(cloneDir, 'VERSION'), 'v2\n')
    await git(cloneDir, ['add', '-A'])
    await git(cloneDir, ['commit', '--quiet', '-m', 'v2 release'])
    await git(cloneDir, ['tag', 'v2031.1.2'])

    // Tags --latest must pass over, on a side commit: a newer beta and a tag that is not a
    // release (git's -v:refname order ranks both above v2031.1.2).
    await git(cloneDir, ['checkout', '--quiet', '-b', 'side'])
    await writeFile(join(cloneDir, 'VERSION'), 'side\n')
    await git(cloneDir, ['add', '-A'])
    await git(cloneDir, ['commit', '--quiet', '-m', 'side'])
    await git(cloneDir, ['tag', 'v2031.1.3-beta.1'])
    await git(cloneDir, ['tag', 'v3000.1.1'])
    await git(cloneDir, ['checkout', '--quiet', 'main'])

    await git(cloneDir, ['push', '--quiet', 'origin', 'main'])
    await git(cloneDir, ['push', '--quiet', '--tags', 'origin'])
    // Belt-and-suspenders: make sure the local origin/main tracking ref
    // reflects the pushes above regardless of git-version push behavior.
    await git(cloneDir, ['fetch', '--quiet', 'origin', 'main'])
  })

  afterAll(async () => {
    await rm(base, { recursive: true, force: true })
  })

  test('explicit ref resolves and checks out that tag', async () => {
    const result = await update(cloneDir, 'v2031.1.1')
    expect(result.newRef).toBe('v2031.1.1')
    expect(logs.some(l => l.includes('updating harness at') && l.includes('v2031.1.1'))).toBe(true)
    expect(logs.some(l => l.includes('harness now at v2031.1.1 (v2031.1.1)'))).toBe(true)
  })

  test('default ref (undefined) resolves to origin/main tip', async () => {
    const result = await update(cloneDir, undefined)
    // main's tip is exactly the v2031.1.2 tagged commit, so describe --tags
    // resolves to the tag name with no distance suffix.
    expect(result.newRef).toBe('v2031.1.2')
    expect(logs.some(l => l.includes('updating harness at') && l.includes('origin/main'))).toBe(true)
  })

  test('--latest resolves to the newest release tag, not a beta or a non-release tag', async () => {
    const result = await update(cloneDir, '--latest')
    expect(result.newRef).toBe('v2031.1.2')
    expect(logs.some(l => l === 'newest release tag: v2031.1.2')).toBe(true)
  })

  test('"latest" (no dashes) also resolves to the newest release tag', async () => {
    const result = await update(cloneDir, 'latest')
    expect(result.newRef).toBe('v2031.1.2')
  })

  test('fetch failure is non-fatal (logs a warning, continues using local refs)', async () => {
    const brokenBase = await mkdtemp(join(tmpdir(), 'syai-update-harness-broken-'))
    try {
      const brokenClone = join(brokenBase, 'harness')
      await initRepoWithCommit(brokenClone)
      await git(brokenClone, ['remote', 'add', 'origin', join(brokenBase, 'does-not-exist.git')])
      const result = await update(brokenClone, 'main')
      expect(result.newRef).toBeTruthy()
      expect(logs.some(l => l.includes('fetch failed, using local refs'))).toBe(true)
    } finally {
      await rm(brokenBase, { recursive: true, force: true })
    }
  })

  test('installs dependencies after the checkout when there is a package.json, and only then', async () => {
    // A release that adds a runtime dependency must land complete, not half-applied.
    const withPkg = await mkdtemp(join(tmpdir(), 'syai-update-harness-pkg-'))
    try {
      await initRepoWithCommit(withPkg)
      // No dependencies: `bun install` is instant but its real branch still runs.
      await writeFile(join(withPkg, 'package.json'), JSON.stringify({ name: 'x', private: true }))
      await git(withPkg, ['add', '-A'])
      await git(withPkg, ['commit', '--quiet', '-m', 'manifest'])
      await update(withPkg, 'HEAD')
      expect(logs).toContain('installing dependencies (bun install)…')
      expect(logs).toContain('dependencies installed')
    } finally {
      await rm(withPkg, { recursive: true, force: true })
    }
    await update(cloneDir, 'v2031.1.1') // cloneDir has no package.json
    expect(logs.some(l => l.includes('installing dependencies'))).toBe(false)
  })

  describe('superproject (submodule) detection', () => {
    test('git.ts showSuperprojectWorkingTree resolves the superproject for a submodule checkout', async () => {
      const superBase = await mkdtemp(join(tmpdir(), 'syai-update-harness-super-'))
      try {
        const superDir = join(superBase, 'super')
        await initRepoWithCommit(superDir)
        const addResult = await execCapture([
          'git', '-C', superDir,
          '-c', 'protocol.file.allow=always',
          'submodule', '--quiet', 'add', remoteDir, 'harness-sub',
        ])
        expect(addResult.code).toBe(0)
        await git(superDir, ['commit', '--quiet', '-m', 'add harness submodule'])

        const subDir = join(superDir, 'harness-sub')
        const superWorkingTree = await showSuperprojectWorkingTree(subDir)
        // git resolves symlinks (e.g. macOS /tmp -> /private/tmp) in its output.
        expect(superWorkingTree).toBe(await realpath(superDir))

        // End-to-end: the superproject planUpdate finds is the one the pin instructions name.
        const resolvedSuper = await realpath(superDir)
        const result = await update(subDir, 'main', superWorkingTree!)
        // git resolves symlinks in the superproject; subDir is the literal dir the update was given.
        expect(logs).toContain(`  git -C "${resolvedSuper}" add "${subDir}"`)
        expect(logs).toContain(`  git -C "${resolvedSuper}" commit -m "Bump harness to ${result.newRef}"`)
      } finally {
        await rm(superBase, { recursive: true, force: true })
      }
    })
  })
})
