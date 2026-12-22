// A job's shells must not read the user's startup files: the sandbox closes the home, so bash printed
// "~/.bashrc: Permission denied" in every command's output on Linux.

import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { jobEnv, ollamaJobEnv, withJobTmp } from '../src/workers/job-command.ts'
import { sdkJobEnv } from '../src/workers/job-sdk.ts'

const home = mkdtempSync('job-shell-')
writeFileSync(join(home, '.bashrc'), 'echo READ-BASHRC >&2\n')

const ambient = { HOME: home, PATH: '/usr/bin:/bin', USER: 'helperbot' }
// SSH_CLIENT makes bash treat the command as a remote shell's, the same branch a socket on stdin takes, on any runner.
const stderrOf = (env: Record<string, string>, command: string) =>
  String(spawnSync('/bin/bash', ['-c', command], { env: { ...env, SSH_CLIENT: 'demo' }, input: '' }).stderr)
// A shell in a shell, and one reached by exec (bash lowers SHLVL again before an exec).
const COMMANDS = ["/bin/bash -c true", "exec /bin/bash -c true", "/usr/bin/env /bin/bash -c '/bin/bash -c true'"]
// A bash built without the remote-shell check never reads the file this way: nothing to show there.
const bashReadsRc = stderrOf({ HOME: home, PATH: '/usr/bin:/bin' }, 'true').includes('READ-BASHRC')

describe('the shells of a job', () => {
  test('every job environment starts with a shell level, whatever the worker was started from', () => {
    for (const from of [ambient, { ...ambient, SHLVL: '0' }]) {
      expect(jobEnv(from).SHLVL).toBe('1')
      expect(sdkJobEnv(from).SHLVL).toBe('1')
      expect(ollamaJobEnv(from, { url: 'http://demo-host:11434', configDir: '/tmp/demo-config', model: 'demo-model' }).SHLVL).toBe('1')
      expect(withJobTmp(jobEnv(from), '/tmp/demo-job/tmp').SHLVL).toBe('1')
    }
  })

  test('no startup file is named to bash either', () => {
    const env = jobEnv({ ...ambient, BASH_ENV: join(home, '.bashrc'), ENV: join(home, '.bashrc') })
    expect(env.BASH_ENV).toBeUndefined()
    expect(env.ENV).toBeUndefined()
  })

  test.skipIf(!bashReadsRc)('bash run with a job environment never reads ~/.bashrc', () => {
    for (const command of COMMANDS) expect(stderrOf(jobEnv(ambient), command)).toBe('')
  })
})
