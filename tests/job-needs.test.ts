// `job run --needs` picks a computer by what it can do, and a computer that could not download a repo is passed over for
// it, with the job tried once more elsewhere. Invented names, temp homes, no network, no ports.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { hasGpu, linuxCard } from '../src/workers/gpu-check.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { moveOnRepoRefusal } from '../src/workers/job-setup-move.ts'
import { createLocalJobRunner } from '../src/workers/local-jobs-service.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { JOB_NEEDS, factsOfInfo, metNeeds, needsOf, type JobNeed } from '../src/workers/needs.ts'
import { pickPlacement, sentLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { cannotRead, noteRepoAccess, repoRefused, UNREADABLE_MS } from '../src/workers/repo-access.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { commandsDir, parseWorkerInfo } from '../src/workers/worker-commands.ts'
import { workerLines } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite, loadWorkers } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const temps: string[] = []
const temp = async () => { const d = await realpath(await mkdtemp(join(tmpdir(), 'syai-needs-'))); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const cand = (computer: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, harnesses: ['claude'], busy: 0, available: true, ...o })

const report = (o: { platform?: string; gpu?: boolean; browser?: boolean; models?: number } = {}) => ({
  version: '1.0.0', os: { platform: o.platform ?? 'Ubuntu', release: '1', arch: 'x64' }, cpuCores: 4,
  memory: { totalBytes: 8, freeBytes: 4 }, disk: null, agents: [], uptimeSec: 1, collectedAt: 1,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: o.models !== undefined },
  ...(o.gpu === undefined ? {} : { gpu: o.gpu }), ...(o.browser === undefined ? {} : { browser: o.browser }),
  ...(o.models === undefined ? {} : { aiSetup: { computer: 'demo', readAt: '', tools: [{ id: 'ollama', installed: { version: null }, signedIn: 'unknown', usage: null, models: Array.from({ length: o.models }, (_, i) => ({ value: `demo-${i}`, id: `demo-${i}`, label: 'demo' })) }] } }),
})

describe('the words', () => {
  test('a comma list; an unknown word lists the known ones', () => {
    expect(needsOf('Mac, gpu,mac')).toEqual({ ok: true, needs: ['mac', 'gpu'] })
    expect(needsOf(undefined)).toEqual({ ok: true, needs: [] })
    const bad = needsOf('mac,fax')
    expect(!bad.ok && bad.error).toBe(`unknown need 'fax' (known: ${JOB_NEEDS.join(', ')})`)
  })

  test('the CLI says the same before asking the daemon', async () => {
    const out: string[] = []
    const code = await runJobCli(['run', '--needs', 'fax', 'x'], {
      home: await temp(), port: 1, env: {}, cwd: '/', write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
      fetch: async () => { throw new Error('the daemon must not be asked') },
    } as never)
    expect(code).not.toBe(0)
    expect(out.join('')).toContain('known: browser, mac, linux, gpu, local-model')
  })

  test('each need is read from what a computer reports', () => {
    expect(metNeeds(factsOfInfo(report({ platform: 'macOS', gpu: true, browser: true, models: 1 }) as never))).toEqual(['browser', 'mac', 'gpu', 'local-model'])
    expect(metNeeds(factsOfInfo(report({ platform: 'Ubuntu', gpu: false, browser: false, models: 0 }) as never))).toEqual(['linux'])
    expect(metNeeds({ platform: 'darwin' })).toEqual(['mac'])
    expect(metNeeds({ platform: 'win32' })).toEqual([])
    expect(metNeeds(factsOfInfo(null))).toEqual([])
  })

  test('an older worker reports no graphics card or models: not known, so not met', () => {
    const info = parseWorkerInfo(report())!
    expect(info.gpu).toBeUndefined()
    expect(metNeeds(factsOfInfo(info))).toEqual(['linux'])
    expect(parseWorkerInfo(report({ gpu: true }))!.gpu).toBe(true)
    expect(parseWorkerInfo({ ...report(), gpu: 'yes' })!.gpu).toBeUndefined()
  })
})

describe('a graphics device', () => {
  test('every Apple-silicon Mac; on Linux a real vendor, not a virtual machine\'s display', async () => {
    expect(await hasGpu({ platform: 'darwin', arch: 'arm64' })).toBe(true)
    expect(await hasGpu({ platform: 'darwin', arch: 'x64' })).toBe(false)
    const root = await temp()
    const at = { platform: 'linux', arch: 'x64', sys: join(root, 'sys'), dev: join(root, 'dev') }
    expect(await hasGpu(at)).toBe(false)
    const card = join(at.sys, 'class', 'drm', 'card0', 'device')
    await mkdir(card, { recursive: true })
    await writeFile(join(card, 'vendor'), '0x1af4\n')
    expect(await hasGpu(at)).toBe(false)
    await writeFile(join(card, 'vendor'), '0x1002\n')
    expect(await hasGpu(at)).toBe(true)
    await rm(join(at.sys, 'class'), { recursive: true })
    await mkdir(at.dev, { recursive: true })
    await writeFile(join(at.dev, 'nvidia0'), '')
    expect(await hasGpu(at)).toBe(true)
  })
})

describe('placement by needs', () => {
  const facts: Record<JobNeed, Partial<PlacementCandidate>> = {
    browser: { browser: true }, mac: { platform: 'darwin' }, linux: { platform: 'linux' }, gpu: { gpu: true }, 'local-model': { localModel: true },
  }

  test('for each need, only a computer that has it is picked, and the sent line names it', () => {
    for (const need of JOB_NEEDS) {
      const p = pickPlacement({ needs: [need] }, [cand('demo-host'), cand('demo-box', { busy: 3, ...facts[need] })])
      expect(p).toMatchObject({ ok: true, computer: 'demo-box', needs: [need] })
      expect(sentLine(p as never)).toContain(`matched needs: ${need}`)
    }
  })

  test('nobody has one of them: the refusal names it and the closest computer', () => {
    const p = pickPlacement({ needs: ['linux', 'gpu'] }, [cand('demo-mac', { platform: 'darwin' }), cand('demo-linux', { platform: 'linux' })])
    const error = !p.ok ? p.error : ''
    expect(error).toContain('No computer has a graphics card')
    expect(error).not.toContain('No computer has Linux')
    expect(error).toContain('Closest: demo-linux, which lacks gpu')
  })

  test('each is met somewhere but by no one computer', () => {
    const p = pickPlacement({ needs: ['mac', 'local-model'] }, [cand('demo-mac', { platform: 'darwin' }), cand('demo-linux', { platform: 'linux', localModel: true })])
    expect(!p.ok && p.error).toContain('No one computer has all of mac, local-model')
    expect(!p.ok && p.error).toContain('Closest: demo-')
  })

  test('a computer that could not read the repo is passed over and named', () => {
    const p = pickPlacement({}, [cand('demo-linux', { noRepoAccess: true }), cand('demo-mac', { busy: 2 })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac' })
    expect(sentLine(p as never)).toContain('skipped demo-linux: it could not download this repo')
    const none = pickPlacement({}, [cand('demo-linux', { noRepoAccess: true })])
    expect(!none.ok && none.error).toContain('No computer can download this repo')
  })
})

const REPO = 'https://git.example.com/demo/widgets.git'
const REFUSED = 'git clone failed: Host key verification failed. / fatal: Could not read from remote repository.'

describe('what counts as refused access', () => {
  const end = { status: 'failed', exitCode: null }
  test('a clone or fetch the computer may not do', () => {
    for (const words of ['Host key verification failed.', 'git@git.example.com: Permission denied (publickey).', 'remote: Repository not found.', "remote: Write access to repository not granted. / fatal: unable to access 'https://git.example.com/demo/widgets/': The requested URL returned error: 403", "fatal: could not read Username for 'https://git.example.com'"]) {
      expect(repoRefused({ ...end, result: `git clone failed: ${words}` })).toBe(true)
      expect(repoRefused({ ...end, result: `git fetch failed: ${words}` })).toBe(true)
    }
  })
  test('not another failure, the job\'s own checkout, or anything after an agent ran', () => {
    expect(repoRefused({ ...end, result: 'git clone failed: Could not resolve host' })).toBe(false)
    expect(repoRefused({ ...end, result: 'git clone failed: The requested URL returned error: 403' })).toBe(false) // a proxy or a rate limit
    expect(repoRefused({ ...end, result: 'git clone failed: could not create work tree: Permission denied' })).toBe(false)
    expect(repoRefused({ ...end, result: `git clone (job checkout) failed: Permission denied (publickey)` })).toBe(false)
    expect(repoRefused({ ...end, result: REFUSED, exitCode: 1 })).toBe(false)
    expect(repoRefused({ ...end, result: REFUSED, tokens: { input: 1 } })).toBe(false)
    expect(repoRefused({ status: 'done', result: REFUSED })).toBe(false)
  })
  test('remembered for 24 hours, or until a job there succeeds; no URL is written', async () => {
    const home = await temp()
    await noteRepoAccess(home, 'demo-linux', REPO, false, 1000)
    expect([...await cannotRead(home, 'https://git.example.com/demo/widgets', 2000)]).toEqual(['demo-linux'])
    expect([...await cannotRead(home, REPO, 1000 + UNREADABLE_MS)]).toEqual([])
    expect(await readFile(join(home, 'job-repo-access.json'), 'utf8')).not.toContain('widgets')
    await noteRepoAccess(home, 'demo-linux', REPO, true, 3000)
    expect([...await cannotRead(home, REPO, 3000)]).toEqual([])
  })
})

const agent = { access: 'full', via: 'loopback' } as const

async function setup(names = ['demo-linux', 'demo-mac']) {
  const home = await temp()
  const aDir = authDir(home)
  for (const name of names) {
    const inv = await createInvite(aDir, name, Date.now())
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!en.ok) throw new Error(en.error)
  }
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const workerCommands = { touchWorker: () => {}, cachedInfo: async (name: string) => ({ info: report({ platform: name === 'demo-mac' ? 'macOS' : 'Ubuntu' }), lastSeen: Date.now(), connected: true }) }
  const call = async (method: string, path: string, body: object | undefined, ctx: object, headers: Record<string, string> = {}) => {
    const req = new Request(`http://x${path}`, { method, headers: { ...body && { 'content-type': 'application/json' }, ...headers }, body: body ? JSON.stringify(body) : undefined })
    const r = (await jobRoutes(req, new URL(req.url), ctx, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localVersion: () => '1.0.0', workerCommands: workerCommands as never }))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const asWorker = (name: string) => ({ access: 'full', via: 'worker', worker: { name, tokenHash: 'demo-enrollment' } })
  const make = async (body: object = {}) => {
    const r = await call('POST', '/api/jobs', { prompt: 'review it', repo: REPO, ...body }, agent)
    expect(r.status).toBe(201)
    return r.body.job as { id: string; worker: string }
  }
  /** `worker` takes the job and ends it. */
  const end = async (worker: string, body: object) => {
    const got = (await jobs.claimNext(worker, 0))!
    return call('POST', `/api/worker/jobs/${got.job.id}/finish`, body, asWorker(worker), { 'x-job-key': got.jobKey })
  }
  return { home, jobs, call, make, end }
}

const refusal = { status: 'failed', result: REFUSED, reason: REFUSED, exitCode: null }

describe('a repo a computer cannot download', () => {
  test('nobody named the computer: the same job goes to the next one, once, and says so', async () => {
    const t = await setup()
    const made = await t.make()
    expect(made.worker).toBe('demo-linux')
    expect((await t.end('demo-linux', refusal)).body).toMatchObject({ ok: true, status: 'queued' })
    const moved = (await t.jobs.get(made.id))!
    expect(moved).toMatchObject({ worker: 'demo-mac', status: 'queued', moved: { from: 'demo-linux' } })
    expect(moved.placed).toContain('could not download the repo')
    // Refused there too: it ends, never a third try.
    expect((await t.end('demo-mac', refusal)).body).toMatchObject({ ok: true, status: 'failed' })
    expect([...await cannotRead(t.home, REPO, Date.now())].sort()).toEqual(['demo-linux', 'demo-mac'])
  })

  test('the next job for that repo skips the computer, and a success there forgets it', async () => {
    const t = await setup()
    await t.make({ on: 'demo-linux' })
    await t.end('demo-linux', refusal)
    const p = await t.call('POST', '/api/jobs/placement', { repo: REPO }, agent)
    expect(p.body).toMatchObject({ ok: true, computer: 'demo-mac' })
    expect((await t.call('POST', '/api/jobs/placement', { repo: 'https://git.example.com/demo/other' }, agent)).body.computer).toBe('demo-linux')
    await t.make({ on: 'demo-linux' })
    await t.end('demo-linux', { status: 'done', result: 'ok', exitCode: 0 })
    expect([...await cannotRead(t.home, REPO, Date.now())]).toEqual([])
  })

  test('no retry: a named computer, or an agent that had started', async () => {
    const t = await setup()
    const named = await t.make({ on: 'demo-linux' })
    expect((await t.end('demo-linux', refusal)).body.status).toBe('failed')
    expect((await t.jobs.get(named.id))!.worker).toBe('demo-linux')
    await rm(join(t.home, 'job-repo-access.json'))
    const ran = await t.make()
    expect((await t.end('demo-linux', { ...refusal, exitCode: 1 })).body.status).toBe('failed')
    expect((await t.jobs.get(ran.id))!.moved).toBeUndefined()
    expect([...await cannotRead(t.home, REPO, Date.now())]).toEqual([])
  })

  test('refused over ssh, the same repo over https is still tried there', async () => {
    const t = await setup()
    await noteRepoAccess(t.home, 'demo-linux', 'git@git.example.com:demo/widgets.git', false, 1000)
    expect([...await cannotRead(t.home, 'ssh://git@git.example.com/demo/widgets', 2000)]).toEqual(['demo-linux'])
    expect([...await cannotRead(t.home, REPO, 2000)]).toEqual([])
  })

  test('a job with the owner\'s setup command moves only where that may run', async () => {
    for (const trusted of [['demo-linux'], ['demo-linux', 'demo-mac']]) {
      const t = await setup()
      const now = Object.fromEntries((await loadWorkers(authDir(t.home))).workers.map(w => [w.name, w.tokenHash]))
      await saveTrustedComputers(t.home, trusted, now) // as the dashboard saves it, for these enrollments
      const made = await t.jobs.create({ worker: 'demo-linux', prompt: 'x', repo: REPO, setupRun: 'bun install', placed: 'Best available: demo-linux' })
      if (!made.ok) throw new Error(made.error)
      expect((await t.end('demo-linux', refusal)).body.status).toBe(trusted.length > 1 ? 'queued' : 'failed')
      expect((await t.jobs.get(made.job.id))!.worker).toBe(trusted.length > 1 ? 'demo-mac' : 'demo-linux')
    }
  })

  test('a cancelled job is not moved', async () => {
    const t = await setup()
    const made = await t.make()
    const got = (await t.jobs.claimNext('demo-linux', 0))!
    await t.jobs.cancel(made.id, 'not needed')
    const r = await t.call('POST', `/api/worker/jobs/${got.job.id}/finish`, refusal, { access: 'full', via: 'worker', worker: { name: 'demo-linux', tokenHash: 'demo-enrollment' } }, { 'x-job-key': got.jobKey })
    expect(r.body.status).toBe('cancelled')
    expect((await t.jobs.get(made.id))!.moved).toBeUndefined()
  })

  test('a worker reporting "macOS" is a Mac for a setup step too', async () => {
    const t = await setup(['demo-mac']) // a Linux worker runs one as well
    const p = await t.call('POST', '/api/jobs/placement', { repo: REPO, setup: 'true' }, agent)
    expect(p.body).toMatchObject({ ok: true, computer: 'demo-mac' })
  })

  test('a named computer without the need is refused with every need it lacks', async () => {
    const t = await setup()
    const r = await t.call('POST', '/api/jobs', { prompt: 'x', on: 'demo-linux', needs: 'mac,gpu' }, agent)
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('demo-linux does not report macOS or a graphics card')
  })
})

describe('a job on this computer', () => {
  test('refused access to the repo: the local runner hands it to a worker instead of ending it', async () => {
    const t = await setup()
    await saveLocalJobs(t.home, { enabled: true })
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'x', repo: REPO, placed: 'Best available: this computer' })
    if (!made.ok) throw new Error(made.error)
    let ended!: () => void
    const done = new Promise<void>(r => { ended = r })
    const workerCommands = { cachedInfo: async () => ({ info: report(), lastSeen: Date.now(), connected: true }) }
    const runner = createLocalJobRunner({
      home: t.home, jobs: t.jobs, waitS: 0, botDirs: async () => [], log: () => {},
      runJob: async (_job, link) => { await link.finish(refusal as never); ended(); return 'ok' },
      moveElsewhere: async (id, jobKey, body) => (await moveOnRepoRefusal({ seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, localVersion: () => '1.0.0', localBrowser: async () => false, localGpu: async () => false, workerCommands: workerCommands as never }, id, LOCAL_WORKER, jobKey, body)).moved,
    })
    await runner.startIfReady()
    await done
    await runner.stop()
    expect(await t.jobs.get(made.job.id)).toMatchObject({ worker: 'demo-linux', status: 'queued', moved: { from: LOCAL_WORKER } })
  })
})

describe('worker list', () => {
  test('each worker\'s line has the needs it meets', async () => {
    const home = await temp()
    await mkdir(join(commandsDir(home), 'info'), { recursive: true })
    await writeFile(join(commandsDir(home), 'info', 'demo-mac.json'), JSON.stringify({ enrollment: 'h', savedAt: 1, info: report({ platform: 'macOS', gpu: true }) }))
    expect((await workerLines(home, [{ name: 'demo-mac', tokenHash: 'h' }], 2)).get('demo-mac')!.needs).toEqual(['mac', 'gpu'])
  })
})

/** A computer's graphics cards as Linux shows them: `node` is the mode of its device file, or none. */
async function cards(list: { n: number; driver: string; vendor?: string; node?: number }[], nvidia: string[] = []) {
  const root = await temp()
  const at = { sys: join(root, 'sys'), dev: join(root, 'dev'), group: join(root, 'group') }
  await mkdir(join(at.dev, 'dri'), { recursive: true })
  await writeFile(at.group, `root:x:0:\ndemo-render:x:${process.getgid!()}:\n`)
  for (const f of nvidia) await writeFile(join(at.dev, f), '')
  for (const c of list) {
    for (const name of [`renderD${c.n}`, `card${c.n - 128}`]) {
      const d = join(at.sys, 'class', 'drm', name)
      await mkdir(join(d, 'device'), { recursive: true })
      await writeFile(join(d, 'dev'), `226:${name.startsWith('render') ? c.n : c.n - 128}\n`)
      await writeFile(join(d, 'device', 'vendor'), `${c.vendor ?? '0x8086'}\n`)
      await symlink(`../../../bus/pci/drivers/${c.driver}`, join(d, 'device', 'driver'))
      if (c.node !== undefined) { await writeFile(join(at.dev, 'dri', name), ''); await chmod(join(at.dev, 'dri', name), c.node) }
    }
  }
  return at
}

describe('the graphics card a check on Linux may draw with', () => {
  const asRoot = process.getuid?.() === 0
  test('the render nodes that may be opened, never card*; and only named files of /sys and /etc', async () => {
    const at = await cards([{ n: 128, driver: 'i915', node: 0o600 }, { n: 129, driver: 'amdgpu', vendor: '0x1002', node: 0o600 }, { n: 130, driver: 'virtio-pci', vendor: '0x1af4', node: 0o600 }])
    const { card, why } = await linuxCard(at)
    expect(why).toBeUndefined()
    expect(card!.devices).toEqual([128, 129].map(n => join(at.dev, 'dri', `renderD${n}`)))
    for (const f of card!.files) expect(f).toMatch(/^\/sys\/dev\/char\/226:12[89]\/(device\/)?(uevent|vendor|device|subsystem_vendor|subsystem_device|revision)$|^\/etc\/(vulkan\/icd\.d|glvnd\/egl_vendor\.d)$/)
    expect(card!.dirs).toEqual([128, 129].map(n => `/sys/dev/char/226:${n}/device/drm/renderD${n}`))
  })
  test.skipIf(asRoot)('a card that is there and may not be opened: none, and the command that changes it', async () => {
    const at = await cards([{ n: 128, driver: 'i915', node: 0 }])
    const r = await linuxCard(at)
    expect(r.card).toBeNull()
    expect(r.why).toBe(`this computer has a graphics card (renderD128, driver i915), but the worker may not open ${join(at.dev, 'dri', 'renderD128')}. Once, on that computer: sudo usermod -aG demo-render "$USER", then restart it`)
    // Another one that may be: that is used, and nothing is said.
    expect(await linuxCard(await cards([{ n: 128, driver: 'i915', node: 0 }, { n: 129, driver: 'amdgpu', node: 0o600 }]))).toMatchObject({ card: { devices: [expect.stringContaining('renderD129')] } })
  })
  test('NVIDIA\'s own driver: its control and card files too, never the one that sets the display; not there yet, the command that makes them', async () => {
    const one = [{ n: 128, driver: 'nvidia', vendor: '0x10de', node: 0o600 }]
    const at = await cards(one, ['nvidiactl', 'nvidia0', 'nvidia-modeset', 'nvidia-uvm'])
    expect((await linuxCard(at)).card!.devices).toEqual([join(at.dev, 'dri', 'renderD128'), join(at.dev, 'nvidiactl'), join(at.dev, 'nvidia0')])
    const r = await linuxCard(await cards(one))
    expect(r).toMatchObject({ card: null, why: expect.stringContaining('sudo systemctl enable --now nvidia-persistenced') })
  })
  test('nouveau is never given to a check: another card is used instead; alone, none, and why', async () => {
    const nouveau = { n: 129, driver: 'nouveau', vendor: '0x10de', node: 0o600 }
    const at = await cards([{ n: 128, driver: 'i915', node: 0o600 }, nouveau])
    const both = await linuxCard(at)
    expect(both.why).toBeUndefined()
    expect(both.card!.devices).toEqual([join(at.dev, 'dri', 'renderD128')])
    expect(JSON.stringify(both.card)).not.toContain('129')
    expect(await linuxCard(await cards([nouveau]))).toEqual({ card: null, why: expect.stringContaining('driver nouveau), but that driver stops under heavy 3D') })
  })
  test.skipIf(asRoot)('nouveau beside a card that may not be opened: the command that opens it is what is said', async () => {
    const r = await linuxCard(await cards([{ n: 128, driver: 'nouveau', vendor: '0x10de', node: 0o600 }, { n: 129, driver: 'i915', node: 0 }]))
    expect(r).toMatchObject({ card: null, why: expect.stringContaining('sudo usermod -aG') })
  })
  test('no card: nothing, and nothing to say; one without a render node is said', async () => {
    expect(await linuxCard(await cards([]))).toEqual({ card: null })
    expect((await linuxCard(await cards([{ n: 128, driver: 'i915' }]))).why).toContain('is not there')
    const at = await cards([])
    await mkdir(join(at.sys, 'class', 'drm', 'card0', 'device'), { recursive: true })
    await writeFile(join(at.sys, 'class', 'drm', 'card0', 'device', 'vendor'), '0x10de\n')
    expect((await linuxCard(at)).why).toContain('no driver offers it')
  })
})
