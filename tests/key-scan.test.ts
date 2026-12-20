// tools/ci/key-scan.sh: what it reads and when it fails. gitleaks is a stand-in that records its arguments,
// so the test needs no download; the real one runs in the Key scan check.

import { describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'

const SCRIPT = join(import.meta.dir, '..', 'tools', 'ci', 'key-scan.sh')

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'syai-key-scan-'))
  const bin = join(dir, 'bin')
  const work = join(dir, 'work')
  mkdirSync(bin)
  mkdirSync(work)
  writeFileSync(join(bin, 'gitleaks'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$GITLEAKS_ARGS"\nexit "${GITLEAKS_EXIT:-0}"\n')
  chmodSync(join(bin, 'gitleaks'), 0o755)
  const args = join(dir, 'args')
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITLEAKS_ARGS: args, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' }
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(['git', ...a], { cwd: work, env })
    if (r.exitCode !== 0) throw new Error(r.stderr.toString())
    return r.stdout.toString().trim()
  }
  git('init', '-q')
  const commit = (message: string) => { git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD') }
  const scan = (base: string, head: string, exit = '0') => {
    const r = Bun.spawnSync([SCRIPT, base, head], { cwd: work, env: { ...env, GITLEAKS_EXIT: exit } })
    return { code: r.exitCode, out: r.stdout.toString() }
  }
  return { commit, scan, scanned: () => readFileSync(args, 'utf8').split('\n').find(l => l.startsWith('--log-opts=')) }
}

describe('key scan', () => {
  test('reads only the new commits, and passes on what gitleaks says', () => {
    const r = repo()
    const base = r.commit('first')
    r.commit('second')
    const head = r.commit('third')
    expect(r.scan(base, head)).toMatchObject({ code: 0, out: expect.stringContaining('Reading 2 commit(s)') })
    expect(r.scanned()).toBe(`--log-opts=${base}..${head}`)
    expect(r.scan(base, head, '1').code).not.toBe(0)
    expect(r.scan(head, head)).toMatchObject({ code: 0, out: expect.stringContaining('No new commits') })
  })
  test('with no base it can read, it reads all of the history', () => {
    const r = repo()
    const head = r.commit('first')
    for (const base of ['', '0'.repeat(40), 'f'.repeat(40)]) {
      expect(r.scan(base, head).code).toBe(0)
      expect(r.scanned()).toBe(`--log-opts=${head}`)
    }
  })
  test('a head it cannot read, or a private session link in a message, fails', () => {
    const r = repo()
    const base = r.commit('first')
    expect(r.scan(base, 'f'.repeat(40)).code).not.toBe(0)
    const head = r.commit(`second\n\nhttps://claude.ai/${'code'}/session_example`)
    expect(r.scan(base, head).code).toBe(1)
  })
})
