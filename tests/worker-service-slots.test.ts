// A worker running several jobs: the stuck-loop watchdog must count every job, not just the last one.
// Injected clock and hand-driven watchdog; no sleeps, no real primary.
import type { RunDeps } from '../src/workers/worker-types.ts'
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { createWorkerService, WORKER_STALL_MS } from '../src/workers/worker-service.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function joinedHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'syai-svcslots-'))
  temps.push(home)
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-mac', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  return home
}

test('one of three jobs ending does not make the loop look stuck while the others run', async () => {
  const home = await joinedHome()
  let now = 1_800_000_000_000
  const box: { deps: RunDeps | null } = { deps: null }
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  let check!: () => void
  const svc = createWorkerService({
    home, waitS: 0, log: () => {}, now: () => now, sleep: async () => {},
    watch: (fn: () => void) => { check = fn; return () => {} },
    runLoop: (async (d: RunDeps) => { box.deps = d; await gate; return { stopped: 'done' } }) as never,
  } as never)
  await svc.start()
  while (!box.deps) await new Promise(r => setImmediate(r))
  const deps = box.deps
  for (const id of ['j-aaaaaa', 'j-bbbbbb', 'j-cccccc']) {
    deps.onJobLoop?.('job-start')
    deps.onState?.({ job: id, state: 'started' })
  }
  expect((await svc.status()).currentJobs).toEqual(['j-aaaaaa', 'j-bbbbbb', 'j-cccccc'])
  // A ends; the loop is waiting for room (it says so), long past the stall time.
  deps.onState?.({ job: 'j-aaaaaa', state: 'finished' })
  deps.onJobLoop?.('job-end')
  expect((await svc.status()).currentJobs).toEqual(['j-bbbbbb', 'j-cccccc'])
  now += WORKER_STALL_MS * 2
  check()
  expect(deps.signal?.aborted).toBe(false)
  expect((await svc.status()).stuck).toBeUndefined()
  // Only when the last job is done and the loop goes quiet is it stuck.
  for (const id of ['j-bbbbbb', 'j-cccccc']) { deps.onState?.({ job: id, state: 'finished' }); deps.onJobLoop?.('job-end') }
  now += WORKER_STALL_MS
  check()
  expect(deps.signal?.aborted).toBe(true)
  release()
  await svc.stop()
}, 10_000)
