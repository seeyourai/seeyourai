// An update gives an existing dashboard LaunchAgent ProcessType Interactive (commands/daemon-process-type.ts), and a
// job's process tree starts at nice 10 (lib/jobs/job-priority.ts). Temp folders and a fake launchctl only: no real
// LaunchAgent is loaded, unloaded or restarted, and nothing outside the temp folder is read or written.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { readFile, rm, stat, writeFile, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { getPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureProcessType, withProcessType } from '../src/commands/daemon-process-type.ts'
import { daemonControl } from '../src/commands/update-daemon.ts'
import { renderTickPlist } from '../src/commands/register-cron.ts'
import { updateJobPlist } from '../src/commands/update-job.ts'
import { processLauncher } from '../src/lib/jobs/launcher.ts'
import { findNice, JOB_NICE, niceArgv } from '../src/lib/jobs/job-priority.ts'

const temps: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-ptype-')); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const LABEL = 'ai.seeyour.daemon'
const DOMAIN = 'gui/501'
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <!-- the owner's own note about <key>ProcessType</key> -->
  <key>Label</key>
  <string>${LABEL}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SEEYOURAI_PORT</key><string>4311</string>
    <key>PATH</key><string>/opt/tools/bin:/usr/bin</string>
  </dict>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
`

/** A fake launchctl: records every call, and fails the bootstraps named in `failBootstraps` (1-based). */
function fake(failing: number[] = [], goneAfter = 0) {
  const calls: string[][] = []
  let boots = 0, looks = 0
  return {
    calls,
    exec: async (cmd: string[]) => {
      // `launchctl print` answers 0 while the service is still loaded.
      if (cmd[1] === 'print') return { code: looks++ < goneAfter ? 0 : 113, stdout: '', stderr: '' }
      calls.push(cmd)
      if (cmd[1] === 'bootstrap' && (looks <= goneAfter && goneAfter > 0 || failing.includes(++boots))) return { code: 5, stdout: '', stderr: 'Input/output error' }
      return { code: 0, stdout: '', stderr: '' }
    },
  }
}

async function plistFile(text = PLIST) {
  const file = join(await temp(), `${LABEL}.plist`)
  await writeFile(file, text, { mode: 0o600 })
  return file
}

describe('ProcessType on an existing dashboard LaunchAgent', () => {
  test('adds the key, keeps the owner\'s own edits, and reloads the job with bootout then bootstrap', async () => {
    const file = await plistFile()
    const f = fake()
    expect(await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec })).toEqual({ did: 'loaded' })
    const text = await readFile(file, 'utf8')
    expect(text).toContain('<key>ProcessType</key>\n  <string>Interactive</string>')
    // Everything else is as it was.
    expect(text).toContain('<key>SEEYOURAI_PORT</key><string>4311</string>')
    expect(text).toContain('/opt/tools/bin:/usr/bin')
    expect(text).toContain("the owner's own note")
    expect(text.replace(/  <key>ProcessType<\/key>\n  <string>Interactive<\/string>\n/, '')).toBe(PLIST)
    expect(f.calls).toEqual([['launchctl', 'bootout', `${DOMAIN}/${LABEL}`], ['launchctl', 'bootstrap', DOMAIN, file]])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  test('does nothing when the key is already there (a key named only in a comment does not count)', async () => {
    const withKey = withProcessType(PLIST)!
    const file = await plistFile(withKey)
    const f = fake()
    expect(await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec })).toEqual({ did: 'present' })
    expect(await readFile(file, 'utf8')).toBe(withKey)
    expect(f.calls).toEqual([])
    // Once is enough: a second run changes nothing.
    const again = fake()
    const first = await plistFile()
    await ensureProcessType({ file: first, label: LABEL, domain: DOMAIN, exec: again.exec })
    await ensureProcessType({ file: first, label: LABEL, domain: DOMAIN, exec: again.exec })
    expect(again.calls.length).toBe(2)
  })

  test('a file that does not declare this label is not touched', async () => {
    const file = await plistFile(PLIST.replace(LABEL, 'ai.seeyour.other'))
    const f = fake()
    const r = await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec })
    expect(r.did).toBe('skipped')
    expect(await readFile(file, 'utf8')).toBe(PLIST.replace(LABEL, 'ai.seeyour.other'))
    expect(f.calls).toEqual([])
  })

  test('a file that is not shaped like a plist, or is missing, is left alone', async () => {
    const odd = await plistFile('<plist><dict><key>Label</key><string>ai.seeyour.daemon</string></dict>\n<!-- cut off')
    expect((await ensureProcessType({ file: odd, label: LABEL, domain: DOMAIN, exec: fake().exec })).did).toBe('skipped')
    expect((await ensureProcessType({ file: join(await temp(), 'none.plist'), label: LABEL, domain: DOMAIN, exec: fake().exec })).did).toBe('skipped')
  })

  test('a file that cannot be written is skipped before anything is unloaded', async () => {
    const file = await plistFile()
    await chmod(join(file, '..'), 0o500)
    const f = fake()
    try {
      const r = await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec })
      // Running as root can write anyway; then it simply loads.
      if (r.did === 'skipped') expect(f.calls).toEqual([])
    } finally { await chmod(join(file, '..'), 0o700) }
  })

  test('a bootstrap that fails puts the old file back and loads it: the dashboard is not left down', async () => {
    const file = await plistFile()
    const f = fake([1, 2, 3, 4, 5]) // the new file fails, every try
    const r = await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec, retryMs: 0 })
    expect(r.did).toBe('restored')
    expect(await readFile(file, 'utf8')).toBe(PLIST)
    expect(f.calls.map(c => c[1])).toEqual(['bootout', ...Array(6).fill('bootstrap')])
  })

  test('a dashboard that is slow to shut down: nothing is loaded until it is gone', async () => {
    const file = await plistFile()
    const f = fake([], 12)
    expect(await ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec, retryMs: 0 })).toEqual({ did: 'loaded' })
    expect(f.calls.map(c => c[1])).toEqual(['bootout', 'bootstrap'])
  })

  test('if the old file will not load either, it says so and how to load it', async () => {
    const file = await plistFile()
    const f = fake([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    await expect(ensureProcessType({ file, label: LABEL, domain: DOMAIN, exec: f.exec, retryMs: 0 })).rejects.toThrow(`launchctl bootstrap ${DOMAIN} ${file}`)
    expect(await readFile(file, 'utf8')).toBe(PLIST)
  })

  test('the update restarts the dashboard that way once, and with the key there it kickstarts as before', async () => {
    const dir = await temp()
    const checkout = join(dir, 'served')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(join(checkout, 'bin'), { recursive: true })
    mkdirSync(join(checkout, 'src'), { recursive: true })
    writeFileSync(join(checkout, 'bin', 'seeyourai'), '#!/bin/sh\n')
    writeFileSync(join(checkout, 'src', 'cli.ts'), '')
    const file = join(dir, 'daemon.plist')
    const old = `<?xml version="1.0"?><plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-lc</string><string>exec "${join(checkout, 'bin', 'seeyourai')}" internal daemon</string></array>
</dict></plist>\n`
    writeFileSync(file, old)
    const seen: string[][] = []
    const exec = async (cmd: string[]) => { seen.push(cmd); return { code: cmd[1] === 'print' && seen.some(c => c[1] === 'bootout') ? 113 : 0, stdout: '', stderr: '' } }
    const control = async () => daemonControl({ port: 4300, home: dir, dir: checkout, unit: { whose: 'ours', file, port: 4311, why: '' }, platform: 'darwin', uid: 501, exec })
    const c = await control()
    if (!c.service) throw new Error(c.why)
    seen.length = 0
    await c.restart()
    expect(seen.map(s => s.slice(0, 2).join(' '))).toEqual(['launchctl bootout', 'launchctl print', 'launchctl bootstrap'])
    expect(await readFile(file, 'utf8')).toContain('<key>ProcessType</key>')
    seen.length = 0
    await c.restart()
    expect(seen).toEqual([['launchctl', 'kickstart', '-k', `gui/501/${LABEL}`]])
  })
})

describe('the other LaunchAgents we write', () => {
  test('the tick, the update job and the dashboard template ask for Interactive', async () => {
    expect(renderTickPlist({ bin: '/opt/demo/bin/seeyourai', path: '/usr/bin', home: '/home/demo', seeyouraiHome: '/home/demo/.seeyourai' })).toContain('<key>ProcessType</key>\n  <string>Interactive</string>')
    expect(updateJobPlist('ai.seeyour.update.abc', ['/bin/true'], {}, '/tmp/x.log')).toContain('<key>ProcessType</key><string>Interactive</string>')
    for (const t of ['ai.seeyour.daemon', 'ai.seeyour.bot']) {
      expect(await readFile(join(import.meta.dir, '..', 'src/templates/services/macos', `${t}.plist.example`), 'utf8')).toContain('<string>Interactive</string>')
    }
  })
})

describe('jobs start at nice 10', () => {
  test('niceArgv puts nice first and leaves the rest alone; no nice means no change', () => {
    expect(niceArgv(['/usr/bin/sandbox-exec', '-p', '(version 1)', 'sh', '-c', 'x'], { nice: '/usr/bin/nice' })).toEqual(['/usr/bin/nice', '-n', String(JOB_NICE), '/usr/bin/sandbox-exec', '-p', '(version 1)', 'sh', '-c', 'x'])
    expect(niceArgv(['bwrap', '--unshare-all', 'claude'], { nice: null })).toEqual(['bwrap', '--unshare-all', 'claude'])
    expect(niceArgv(['claude'], { platform: 'win32' })).toEqual(['claude'])
    expect(findNice(() => false)).toBeNull()
    expect(findNice(p => p === '/bin/nice')).toBe('/bin/nice')
  })

  test.skipIf(!existsSync('/usr/bin/nice'))('a launched job runs 10 nicer than what starts it, with its own pid and process group, and the kill path still works', async () => {
    const dir = await temp()
    const child = processLauncher.start({ argv: ['/bin/sh', '-c', 'echo $$; echo ready; exec sleep 30'], cwd: dir, env: { PATH: '/usr/bin:/bin' } })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (c: string) => { out += c })
    child.stderr.on('data', () => {})
    const closed = new Promise<void>(r => child.on('close', () => r()))
    const exited = new Promise<number | null>(r => child.on('exit', (code, sig) => r(code ?? (sig ? 128 : null))))
    for (let i = 0; i < 200 && !out.includes('ready'); i++) await Bun.sleep(25)
    // The program's own niceness (from the shell's pid, which is the pid the launcher returned).
    expect(Number(out.split('\n')[0])).toBe(child.pid!)
    // A sandbox that forbids setpriority makes `nice` warn and carry on; the level is only asserted where it can be set.
    const canSet = Bun.spawnSync(['/usr/bin/nice', '-n', '10', '/usr/bin/true']).stderr.toString() === ''
    // `nice` adds to the level it is started at, which is not 0 on every computer (a CI runner starts its work raised).
    const own = getPriority()
    if (canSet) expect({ own, job: getPriority(child.pid!) }).toEqual({ own, job: Math.min(own + 10, 20) })
    // The pid the launcher reports IS the program's, and leads its own group: the group kill the runner does reaches it.
    expect(child.pid).toBeGreaterThan(1)
    process.kill(-child.pid!, 0)
    process.kill(-child.pid!, 'SIGKILL')
    await exited
    await closed
    expect(() => process.kill(child.pid!, 0)).toThrow()
  })

  test('the pid of a started job answers to signals through nice (exec keeps it)', async () => {
    if (!existsSync('/usr/bin/nice')) return
    const child = spawn(...(([a, ...r]) => [a!, r] as const)(niceArgv(['/bin/sleep', '30'])), { detached: true, stdio: 'ignore' })
    await Bun.sleep(100)
    child.kill('SIGTERM')
    const code = await new Promise<string | null>(r => child.on('exit', (_c, sig) => r(sig)))
    expect(code).toBe('SIGTERM')
  })
})
