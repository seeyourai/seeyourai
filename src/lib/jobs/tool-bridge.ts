// How a job's tool server and the runner that started it talk, with no network and no key in the
// job: files in a folder in the runner's own run folder (never the job's folder: the job's sandbox cannot write there, so it cannot forge a request or an answer). The tool server (commands/job-tools-server.ts)
// writes `req-<id>.json`; the runner, which holds the link to the primary and the job key, sends it
// there and writes `res-<id>.json`. The job never holds a key or an address, and what it can ask is
// only what the primary allows its own key (job-files.ts), so the folder adds no power.

import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { ToolResult } from './job-tools.ts'

const MAX_REQ_BYTES = 96 * 1024
const MAX_IN_FLIGHT = 2
const REQ_RE = /^req-([a-f0-9]{16})\.json$/

export type BridgeSend = (call: unknown) => Promise<ToolResult>

async function put(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, text, { mode: 0o600 })
  await rename(tmp, file)
}

/** The job's side: send one call and wait for the runner's answer. */
export async function callBridge(dir: string, call: unknown, o: { timeoutMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<ToolResult> {
  const id = randomBytes(8).toString('hex')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await put(join(dir, `req-${id}.json`), JSON.stringify(call))
  const sleep = o.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const until = Date.now() + (o.timeoutMs ?? 60_000)
  const resFile = join(dir, `res-${id}.json`)
  for (;;) {
    const text = await readFile(resFile, 'utf8').catch(() => null)
    if (text !== null) {
      await rm(resFile, { force: true }).catch(() => {})
      try { return JSON.parse(text) as ToolResult } catch { return { ok: false, error: 'the runner answered with something unreadable', status: 502 } }
    }
    if (Date.now() > until) return { ok: false, error: 'the runner did not answer in time', status: 504 }
    await sleep(o.pollMs ?? 100)
  }
}

/** The runner's side: answer every request waiting, once each. Returns how many it took up. */
export function bridgeRunner(dir: string, send: BridgeSend): { tick(): Promise<number>; idle(timeoutMs?: number): Promise<void> } {
  const taken = new Set<string>()
  const running = new Set<Promise<void>>()
  const handle = async (name: string, id: string) => {
    const file = join(dir, name)
    let result: ToolResult
    try {
      // A request is a plain file of ours-to-read; a link or an oversize file is refused unread.
      const st = await lstat(file)
      if (!st.isFile() || st.nlink > 1 || st.size > MAX_REQ_BYTES) result = { ok: false, error: 'not a request', status: 400 }
      else {
        let call: unknown
        try { call = JSON.parse(await readFile(file, 'utf8')) } catch { call = null }
        result = call === null ? { ok: false, error: 'the request is not JSON', status: 400 } : await send(call)
      }
    } catch (e) {
      result = { ok: false, error: `the tool call failed: ${e instanceof Error ? e.message : String(e)}`, status: 502 }
    }
    await put(join(dir, `res-${id}.json`), JSON.stringify(result)).catch(() => {})
    await rm(file, { force: true }).catch(() => {})
  }
  return {
    tick: async () => {
      let n = 0
      // Only a real folder, not a link to somewhere else, is read or written.
      const here = await lstat(dir).catch(() => null)
      if (!here || !here.isDirectory()) return 0
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        const m = REQ_RE.exec(name)
        if (!m || taken.has(name)) continue
        if (running.size >= MAX_IN_FLIGHT) break
        taken.add(name)
        n++
        const p = handle(name, m[1]!).finally(() => running.delete(p))
        running.add(p)
      }
      return n
    },
    // Waits for the calls in flight, but not forever: a stuck call does not hold up the end of the job.
    idle: async (timeoutMs = 10_000) => {
      const until = Date.now() + timeoutMs
      while (running.size && Date.now() < until) {
        await Promise.race([Promise.all([...running]), new Promise<void>(r => setTimeout(r, 100))])
      }
    },
  }
}
