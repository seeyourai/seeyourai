// A worker that is killed while a job runs, and what its next start does with the program that lived on (src/workers/job-groups.ts):
// ended before the first request for work, whatever became of the job's folder; nothing else is touched. The worker that is killed is
// a process of its own, the programs are real, and each test ends what it started. Every job has its own id.

import { afterEach, expect } from 'bun:test'
import { chmod, mkdir, readdir, readFile, realpath, rename, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'
import type { Tailnet } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { createJobGroups, defaultGroupMembers } from '../src/workers/job-groups.ts'
import { JOB_TAG_ENV } from '../src/workers/job-sweep.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import { sweepLeftovers } from '../src/workers/worker-run-job.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import type { PrimaryFile, RunDeps } from '../src/workers/worker-types.ts'

const { test, describe } = needs('ps', 'lsof')

const started = new Set<number>()
const end = (pid: number) => { for (const p of [-pid, pid]) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
afterEach(() => { for (const pid of started) end(pid); started.clear() })

const alive = (pid: number) => {
  const state = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return state !== '' && !state.startsWith('Z')
}
const until = async (ok: () => boolean | Promise<boolean>, what: string) => { for (let i = 0; i < 1000; i++) { if (await ok()) return; await Bun.sleep(10) } throw new Error(`gave up waiting for ${what}`) }
const there = (p: string) => stat(p).then(() => true, () => false)

const PRIMARY = { nodeId: 'np', userId: 'u1', tagged: false, name: 'demo-host', hostname: 'demo-host', ips: ['192.0.2.1'] }
const SELF = { nodeId: 'nw', userId: 'u1', tagged: false, name: 'demo-linux', hostname: 'demo-linux', ips: ['192.0.2.2'] }
const net: Tailnet = { whois: async (ip: string) => [SELF, PRIMARY].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self: SELF, peers: [PRIMARY] }) } as never

/** A worker's home, joined to a primary that is not there; its jobs' program writes down its pid and hangs, or ends at once for "end". */
async function worker() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-left-')))
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'syai-left-s-')))
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://192.0.2.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  const claude = join(scratch, 'fake-claude')
  await writeFile(claude, `#!/bin/bash
IFS= read -r turn
# Only what then hangs writes down its pid: a worker killed before it handed over the task leaves a program that ends by itself.
# Not sleep: macOS does not show the environment of its own programs, and so not the job's tag.
case "$turn" in *hang*) exec "${process.execPath}" "${scratch}/hang.js" ;; esac
echo $$ > "${scratch}/$${JOB_TAG_ENV}"
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.341"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done."}'
`)
  await chmod(claude, 0o755)
  await writeFile(join(scratch, 'hang.js'), `const { renameSync, writeFileSync } = require('node:fs')
const at = ${JSON.stringify(scratch)} + '/' + process.env.${JOB_TAG_ENV}
writeFileSync(at + '.tmp', String(process.pid))
renameSync(at + '.tmp', at)
setInterval(() => {}, 1000)
`)
  const root = join(home, 'jobs')
  const records = join(home, 'worker', 'job-pids')
  return {
    home, scratch, claude, root, records,
    /** The pid of the program job `id` started, once it runs and is written down. */
    program: async (id: string) => {
      await until(async () => await there(join(scratch, id)) && await there(join(records, `${id}.pid`)), `the program of ${id}`)
      const pid = Number(await readFile(join(scratch, id), 'utf8'))
      started.add(pid)
      return pid
    },
  }
}
type W = Awaited<ReturnType<typeof worker>>
const deps = (w: W): RunDeps => ({ home: w.home, tailnet: net, botDirs: [], env: { PATH: process.env.PATH, HOME: w.scratch }, userHome: w.scratch, claudeBin: w.claude, tmpBase: join(w.scratch, 'tmp'), jobSandbox: async () => ({ ok: true }), authKind: async () => undefined, waitS: 0, pause: () => Bun.sleep(5) }) as never

/** Start a worker as a process of its own that is given one job, `id`, and wait until the job's program runs. */
async function workerWithJob(w: W, id: string) {
  const script = join(w.scratch, `worker-${id}.ts`)
  const src = join(import.meta.dir, '..', 'src', 'workers', 'worker-agent.ts')
  await writeFile(script, `import { runWorker } from ${JSON.stringify(src)}
const nodes = ${JSON.stringify([SELF, PRIMARY])}
let given = false
await runWorker({
  home: ${JSON.stringify(w.home)}, userHome: ${JSON.stringify(w.scratch)}, claudeBin: ${JSON.stringify(w.claude)}, botDirs: [], waitS: 0, tmpBase: ${JSON.stringify(join(w.scratch, 'tmp'))},
  env: { PATH: process.env.PATH, HOME: ${JSON.stringify(w.scratch)} }, jobSandbox: async () => ({ ok: true }), authKind: async () => undefined, pause: () => Bun.sleep(5),
  tailnet: { whois: async ip => nodes.find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self: nodes[0], peers: [nodes[1]] }) },
  fetch: async url => {
    if (!new URL(url).pathname.endsWith('/worker/next')) return Response.json({ cancel: false })
    if (!given) { given = true; return Response.json({ job: { id: ${JSON.stringify(id)}, prompt: 'hang', timeoutSec: 600, jobKey: 'key-1' } }) }
    await Bun.sleep(50)
    return new Response(null, { status: 204 })
  },
})
`)
  const p = Bun.spawn([process.execPath, script], { cwd: w.scratch, env: { PATH: process.env.PATH, HOME: w.scratch, TMPDIR: tmpdir() }, stdin: 'ignore', stdout: 'ignore', stderr: 'inherit', detached: true } as never)
  started.add(p.pid)
  const pid = await w.program(id)
  return { pid, worker: p, kill: async () => { p.kill('SIGKILL'); await p.exited; expect(alive(pid)).toBe(true) } }
}

/** Start the worker here, give it `jobs`, and stop it once it asked for work with none left to give and none running. `onAsk`: at its first request for work. */
async function startAgain(w: W, o: { onAsk?: () => void | Promise<void>; jobs?: { id: string; prompt: string }[]; more?: Partial<RunDeps> } = {}) {
  const logs: string[] = []
  const finished: Record<string, { status: string; reason?: string }> = {}
  const give = [...(o.jobs ?? [])]
  const all = give.length
  let asked = false
  const ac = new AbortController()
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    const fin = /\/jobs\/([^/]+)\/finish$/.exec(path)
    if (fin) finished[fin[1]!] = JSON.parse(String(init!.body))
    if (!path.endsWith('/worker/next')) return Response.json({ cancel: false })
    if (!asked) { asked = true; await o.onAsk?.() }
    const j = give.shift()
    if (j) return Response.json({ job: { ...j, timeoutSec: 600, jobKey: 'key-2' } })
    if (Object.keys(finished).length === all) ac.abort()
    return new Response(null, { status: 204 })
  }
  await runWorker({ ...deps(w), ...o.more, fetch, log: (l: string) => { logs.push(l) }, signal: ac.signal } as never)
  expect(asked).toBe(true)
  return { logs, finished, killed: logs.filter(l => l.startsWith('killed what job')) }
}

/** A process of its own group that stands in `cwd`, as a shell of the owner's does. */
function stands(cwd: string, env: Record<string, string> = {}): number {
  const p = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { cwd, env: { PATH: process.env.PATH, ...env }, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true } as never)
  started.add(p.pid)
  return p.pid
}
/** A record as a worker that was killed left it, written `ageMs` ago. */
async function record(w: W, id: string, pid: number, ageMs = 0) {
  await mkdir(w.records, { recursive: true })
  const f = join(w.records, `${id}.pid`)
  await writeFile(f, `${pid}\n`)
  const at = new Date(Date.now() - ageMs)
  await utimes(f, at, at)
}

describe('a worker killed while a job runs, and started again', () => {
  test('what the job left running is gone before the first request for work, with one line in the log', async () => {
    const w = await worker()
    const run = await workerWithJob(w, 'j-leftaa01')
    await run.kill()
    let atAsk: boolean | null = null
    const { killed } = await startAgain(w, { onAsk: () => { atAsk = alive(run.pid) } })
    expect(atAsk as boolean | null).toBe(false)
    expect(killed).toEqual(['killed what job j-leftaa01 left running'])
    expect(await readdir(w.records)).toEqual([])
    expect(await there(join(w.root, 'j-leftaa01'))).toBe(false)
  }, 15_000)

  test('the same when the job\'s folder was moved away already', async () => {
    const w = await worker()
    const run = await workerWithJob(w, 'j-leftaa02')
    await run.kill()
    await mkdir(join(w.root, '.kept'), { recursive: true })
    await rename(join(w.root, 'j-leftaa02'), join(w.root, '.kept', 'j-leftaa02'))
    let atAsk: boolean | null = null
    const { killed } = await startAgain(w, { onAsk: () => { atAsk = alive(run.pid) } })
    expect(atAsk as boolean | null).toBe(false)
    expect(killed).toHaveLength(1)
  }, 15_000)

  test('a shell of the owner in the job\'s folder goes on', async () => {
    const w = await worker()
    const run = await workerWithJob(w, 'j-leftaa03')
    const shell = stands(join(w.root, 'j-leftaa03'))
    await run.kill()
    await startAgain(w)
    expect(alive(run.pid)).toBe(false)
    expect(alive(shell)).toBe(true)
  }, 15_000)

  test('a process that left the job\'s group is ended too, by the job\'s tag, where it stands in the job\'s folder', async () => {
    const w = await worker()
    const run = await workerWithJob(w, 'j-leftaa04')
    const away = stands(join(w.root, 'j-leftaa04'), { [JOB_TAG_ENV]: 'j-leftaa04' })
    await run.kill()
    const { killed } = await startAgain(w)
    expect([alive(run.pid), alive(away)]).toEqual([false, false])
    expect(killed).toHaveLength(1)
  }, 15_000)

  test('two workers\' homes on one computer: each ends its own, also when both ran the same job', async () => {
    const [a, b] = [await worker(), await worker()]
    const [one, two] = [await workerWithJob(a, 'j-leftaa05'), await workerWithJob(b, 'j-leftaa05')]
    await one.kill()
    const { logs } = await startAgain(a)
    expect([alive(one.pid), alive(two.pid)]).toEqual([false, true])
    // The other home's run carries the same job's tag, so this home does not call the job over.
    expect(logs.join('\n')).toContain('job j-leftaa05: cannot tell whether what it started still runs')
  }, 15_000)
})

describe('what is not a leftover', () => {
  test('a job that runs in another worker process of the same home, and its folder', async () => {
    const w = await worker()
    const run = await workerWithJob(w, 'j-leftbb01')
    // The look itself, which does not go by who holds a job slot: a live copy of an agent holds none.
    const logs: string[] = []
    await sweepLeftovers(deps(w), l => { logs.push(l) })
    expect(logs).toEqual([])
    expect(alive(run.pid)).toBe(true)
    expect(await there(join(w.root, 'j-leftbb01'))).toBe(true)
  }, 15_000)

  test('a process id that was used again, by something elsewhere: not touched, and the record goes', async () => {
    const w = await worker()
    const other = stands(w.scratch)
    await record(w, 'j-leftbb02', other, 60_000)
    const { killed } = await startAgain(w)
    expect(killed).toEqual([])
    expect(alive(other)).toBe(true)
    expect(await readdir(w.records)).toEqual([])
  }, 15_000)

  test('a process id that was used again, by a shell in a job folder: not touched, and that job does not start here; another one does', async () => {
    const w = await worker()
    await mkdir(join(w.root, 'j-leftbb03'), { recursive: true })
    const shell = stands(join(w.root, 'j-leftbb03'))
    await record(w, 'j-leftbb03', shell, 60_000)
    const { finished, logs, killed } = await startAgain(w, { jobs: [{ id: 'j-leftbb03', prompt: 'end' }, { id: 'j-leftbb04', prompt: 'end' }] })
    expect(alive(shell)).toBe(true)
    expect(killed).toEqual([])
    expect(finished['j-leftbb03']).toMatchObject({ status: 'failed', reason: 'what an earlier run of this job started on this worker may still run, so it was not started there again' })
    expect(finished['j-leftbb04']!.status).toBe('done')
    expect(logs.filter(l => l.includes('job j-leftbb03: cannot tell whether what it started still runs'))).toHaveLength(1)
    expect(await readdir(w.records)).toContain('j-leftbb03.pid')
    expect(await there(join(w.scratch, 'j-leftbb03'))).toBe(false) // its program never began
    // Once that shell is gone, the job may run here again.
    end(shell)
    await until(() => !alive(shell), 'the shell to end')
    const again = await startAgain(w, { jobs: [{ id: 'j-leftbb03', prompt: 'end' }] })
    expect(again.finished['j-leftbb03']!.status).toBe('done')
  }, 15_000)

  test('a process in a job folder whose start time cannot be read: left alone, and its record stays', async () => {
    const w = await worker()
    const dir = join(w.root, 'j-leftbb07')
    await mkdir(dir, { recursive: true })
    const some = stands(dir)
    await record(w, 'j-leftbb07', some, 60_000)
    for (const table of [[], [{ pid: some, ppid: 1, key: 'x', started: NaN }]]) {
      const logs: string[] = []
      const groups = createJobGroups({ dir: w.records, log: l => { logs.push(l) }, table: async () => table })
      expect([...await groups.endLeft([w.root])]).toEqual(['j-leftbb07'])
      expect(logs.join('\n')).toContain(`when process ${some} began could not be read`)
      expect(alive(some)).toBe(true)
    }
    expect(await readdir(w.records)).toContain('j-leftbb07.pid')
  }, 15_000)

  test.skipIf(process.platform !== 'linux')('Linux: where a process stands is known without lsof', async () => {
    const w = await worker()
    const some = stands(w.scratch)
    const only = join(w.scratch, 'only-ps')
    await mkdir(only)
    await symlink(Bun.which('ps')!, join(only, 'ps'))
    const path = process.env.PATH
    process.env.PATH = only
    try { expect(await defaultGroupMembers(some)).toEqual([{ pid: some, cwd: w.scratch }]) } finally { process.env.PATH = path }
  }, 15_000)

  test('a process whose folder is not known: left alone, its record and the job\'s folder stay, and the job does not start here', async () => {
    const w = await worker()
    const dir = join(w.root, 'j-leftbb05')
    await mkdir(dir, { recursive: true })
    const some = stands(dir)
    await record(w, 'j-leftbb05', some)
    const { finished } = await startAgain(w, { jobs: [{ id: 'j-leftbb05', prompt: 'end' }], more: { groupMembers: async pgid => [{ pid: pgid, cwd: null }] } })
    expect(alive(some)).toBe(true)
    expect(finished['j-leftbb05']!.status).toBe('failed')
    expect(await readdir(w.records)).toContain('j-leftbb05.pid')
    expect(await there(dir)).toBe(true)
  }, 15_000)

  test('a job that ended normally leaves no record', async () => {
    const w = await worker()
    let during: string[] = []
    const { finished } = await startAgain(w, { jobs: [{ id: 'j-leftbb06', prompt: 'end' }], more: { onState: s => { if (s.state === 'started') during = readdirSync(w.records) } } })
    expect(finished['j-leftbb06']!.status).toBe('done')
    expect(during).toContain('j-leftbb06.pid')
    expect(await readdir(w.records)).toEqual([])
  }, 15_000)
})
