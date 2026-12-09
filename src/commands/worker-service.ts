// Background worker loop managed by the dashboard daemon (docs/WORKERS.md).
//
// Starts automatically with the daemon when <home>/worker/primary.json exists and is not paused,
// and can be started/stopped via /api/worker-service/* without restarting the daemon.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { localTailnet, type Tailnet } from '../lib/access/host-credential.ts'
import { botRefs } from '../lib/bot/bot-roster.ts'
import type { WorkerServiceControl, WorkerServiceStatus } from './job-routes.ts'
import { isWorkerPaused, joinPrimary, loadPrimary, runWorker, type RunDeps, type WorkerManageDeps } from './worker-agent.ts'

export interface WorkerServiceOpts {
  home: string
  botsDir?: string
  harnessDir?: string
  hasSession?: (session: string) => Promise<boolean>
  version?: string
  port?: number
  tailnet?: Tailnet
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  env?: Record<string, string | undefined>
  userHome?: string
  botDirs?: () => Promise<string[]>
  bins?: RunDeps['bins']
  ollama?: RunDeps['ollama']
  manage?: WorkerManageDeps
  waitS?: number
  log?: (line: string) => void
  /** Certificate check at join (tests: a fake network). */
  probe?: Parameters<typeof joinPrimary>[1]['probe']
  now?: () => number
}

export async function defaultBotDirs(home: string): Promise<string[]> {
  const homes = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? [home] : [...new Set([home, join(homedir(), '.seeyourai')])]
  const dirs: string[] = []
  for (const h of homes) for (const r of await botRefs({ seeyouraiHome: h, includeDeclared: true }).catch(() => [])) dirs.push(r.dir)
  return [...new Set(dirs)]
}

export interface DaemonWorkerService extends WorkerServiceControl {
  startIfReady: () => Promise<void>
}

export function createWorkerService(o: WorkerServiceOpts): DaemonWorkerService {
  const log = o.log ?? ((l: string) => process.stderr.write(`worker: ${l}\n`))
  let controller: AbortController | null = null
  let runningPromise: Promise<void> | null = null
  let currentJob: string | null = null
  let lastError: string | null = null

  const start: WorkerServiceControl['start'] = async () => {
    if (controller) return { ok: true }
    const primary = await loadPrimary(o.home)
    if (!primary) return { ok: false, error: "this computer has not joined a primary: seeyourai worker join '<link>'" }
    if (await isWorkerPaused(o.home)) return { ok: false, error: 'this worker is paused: seeyourai worker start' }

    const ac = new AbortController()
    controller = ac
    lastError = null
    currentJob = null
    const botDirs = await (o.botDirs ? o.botDirs() : defaultBotDirs(o.home))

    runningPromise = (async () => {
      try {
        const out = await runWorker({
          home: o.home,
          tailnet: o.tailnet ?? localTailnet,
          fetch: o.fetch,
          now: o.now,
          bins: o.bins,
          ollama: o.ollama,
          env: o.env ?? process.env,
          userHome: o.userHome ?? homedir(),
          botDirs,
          signal: ac.signal,
          waitS: o.waitS,
          log,
          manage: {
            version: o.version,
            botsDir: o.botsDir,
            harnessDir: o.harnessDir,
            hasSession: o.hasSession,
            port: o.port,
            ...o.manage,
          },
          onState: s => {
            if (s.state === 'started') currentJob = s.job
            else if (s.state === 'finished' || s.state === 'cleaned') currentJob = null
          },
        })
        if ('error' in out) {
          lastError = out.error
          log(out.error)
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e)
        log(`worker loop failed: ${lastError}`)
      } finally {
        if (controller === ac) {
          controller = null
          runningPromise = null
          currentJob = null
        }
      }
    })()

    return { ok: true }
  }

  const stop: WorkerServiceControl['stop'] = async () => {
    if (!controller) return
    const p = runningPromise
    controller.abort()
    if (p) await p.catch(() => {})
  }

  const status: WorkerServiceControl['status'] = async (): Promise<WorkerServiceStatus> => {
    const primary = await loadPrimary(o.home)
    const paused = await isWorkerPaused(o.home)
    return {
      joined: primary ? { name: primary.name, url: primary.url } : null,
      paused,
      running: controller !== null,
      currentJob,
      lastError,
    }
  }

  const startIfReady = async () => {
    await start()
  }

  const join: NonNullable<WorkerServiceControl['join']> = async link => {
    const r = await joinPrimary(link, { home: o.home, tailnet: o.tailnet ?? localTailnet, fetch: o.fetch, probe: o.probe, now: o.now })
    if (!r.ok) { log(`join refused: ${r.error}`); return r }
    log(`joined ${r.url} as '${r.name}'`)
    const s = await start()
    if (!s.ok) lastError = s.error
    return { ok: true, name: r.name, url: r.url }
  }

  return { start, stop, status, startIfReady, join }
}
