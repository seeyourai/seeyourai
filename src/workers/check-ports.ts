// The ports a repo's check gets (check-phase.ts), and the watch on what listens there.
//
// A small fixed pool, below the system's ephemeral range and away from the dashboard's port, cut into blocks: each running
// check has one block to itself, on the whole computer. The block is held by a socket the WORKER listens on, on a port next to
// the pool that no check may use: another worker process on this computer cannot take the same block, and a worker that died
// leaves nothing behind.
//
// THE WATCH. macOS's sandbox keeps a check to its own ports, but it cannot keep a listener on this computer alone: "localhost" in
// a rule means every address of this computer, so a server bound to 0.0.0.0 is reachable from the LAN and the tailnet. So the
// worker looks, several times a second, at what listens on the block, and anything on an address other than 127.0.0.1 or ::1
// ends the check at once. It is a watch, not a wall: such a server is reachable for the moment until it is seen.
// It looks at the ports, not at a list of the check's processes: a process that hides from its family is seen all the same,
// and the sandbox lets the check listen nowhere else.

import { execFile } from 'node:child_process'
import { createServer, type Server } from 'node:net'

export const CHECK_POOL = { base: 41000, each: 16, blocks: 8 } as const
/** How long between two looks at the listeners. */
export const WATCH_EVERY_MS = 250
/** Looks in a row that may fail before the check is ended: a watch that cannot see is no watch. */
export const WATCH_MISSES = 3

/** The ports of one block. */
export const blockPorts = (block: number): number[] => Array.from({ length: CHECK_POOL.each }, (_, i) => CHECK_POOL.base + block * CHECK_POOL.each + i)
/** The port the worker itself listens on while a block is in use. */
export const blockLockPort = (block: number): number => CHECK_POOL.base + CHECK_POOL.blocks * CHECK_POOL.each + block

export interface Listener { pid: number; address: string; port: number }
/** What listens on these ports now; null when that could not be found out. */
export type Look = (ports: readonly number[]) => Promise<Listener[] | null>

/** `lsof -F pn` output as listeners. */
export function parseListeners(out: string): Listener[] {
  const found: Listener[] = []
  let pid = 0
  for (const l of out.split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1))
    const m = /^n(.+):(\d+)$/.exec(l)
    if (m) found.push({ pid, address: m[1]!, port: Number(m[2]) })
  }
  return found
}

/** Is this listener reachable from this computer only? */
export const loopbackOnly = (l: Listener): boolean => l.address === '127.0.0.1' || l.address === '[::1]'

/** lsof, by its full path (a service's PATH may not have it). It exits 1 with nothing said when nothing listens. */
export const lookAtListeners: Look = ports => new Promise(res => {
  const list = [...ports].sort((a, b) => a - b)
  execFile('/usr/sbin/lsof', ['-nP', `-iTCP:${list.join(',')}`, '-sTCP:LISTEN', '-F', 'pn'], { env: { LC_ALL: 'C' }, timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }, (e, out, err) => {
    const code = e ? (e as { code?: unknown }).code : 0
    res((code === 0 || code === 1) && !err.trim() ? parseListeners(out) : null)
  })
})

/** Listen on one address and port: the server, 'taken', or 'none' when this computer has no such address. Any other refusal throws. */
function hold(port: number, host: string): Promise<Server | 'taken' | 'none'> {
  return new Promise((res, rej) => {
    const s = createServer(c => c.destroy())
    s.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE') res('taken')
      else if (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT') res('none')
      else rej(e)
    })
    s.listen({ port, host, exclusive: true }, () => res(s))
  })
}
const close = (s: Server): Promise<void> => new Promise(r => { s.close(() => r()) })

/** Can every port be taken on every kind of address? (A listener on one of them does not stop a bind to another.) */
async function allFree(ports: readonly number[]): Promise<boolean> {
  for (const port of ports) for (const host of ['127.0.0.1', '::1', '0.0.0.0', '::']) {
    const s = await hold(port, host)
    if (s === 'taken') return false
    if (s !== 'none') await close(s)
  }
  return true
}

export type PortClaim = { ok: true; ports: number[]; release: () => Promise<void> } | { ok: false; error: string }

/**
 * Take a block nobody uses. Before it is given out the watch must prove itself: the worker listens on the block's first port
 * for a moment, and a look that does not see that listener means no check runs here.
 */
export async function claimCheckPorts(look: Look = lookAtListeners): Promise<PortClaim> {
  try {
    for (let block = 0; block < CHECK_POOL.blocks; block++) {
      const lock = await hold(blockLockPort(block), '127.0.0.1')
      if (typeof lock === 'string') continue
      let keep = false
      try {
        const ports = blockPorts(block)
        const before = await look(ports)
        if (before === null) return { ok: false, error: 'the worker could not look at what listens on this computer' }
        if (before.length || !await allFree(ports)) continue
        const probe = await hold(ports[0]!, '127.0.0.1')
        if (typeof probe === 'string') continue
        const seen = await look(ports)
        await close(probe)
        if (!seen?.some(l => l.port === ports[0])) return { ok: false, error: 'the worker could not see its own test listener, so it could not watch the check' }
        keep = true
        return { ok: true, ports, release: () => close(lock) }
      } finally { if (!keep) await close(lock) }
    }
    return { ok: false, error: 'every block of check ports on this computer is in use: try again in a moment' }
  } catch (e) { return { ok: false, error: `the check's ports could not be reserved (${e instanceof Error ? e.message : String(e)})` } }
}

/** Look at the ports until stopped. `onBad` is called once, with why the check must end. */
export function watchListeners(o: { ports: readonly number[]; look?: Look; everyMs?: number; onBad: (why: string) => void }): { stop(): void } {
  const look = o.look ?? lookAtListeners
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let misses = 0
  const bad = (why: string) => { if (!stopped) { stopped = true; o.onBad(why) } }
  const round = async () => {
    const seen = await look(o.ports).catch(() => null)
    if (stopped) return
    if (seen === null) { if (++misses >= WATCH_MISSES) return bad('the worker could no longer see what the check listens on') }
    else {
      misses = 0
      const wide = seen.find(l => !loopbackOnly(l))
      if (wide) return bad(`it listened on ${wide.address === '*' ? 'every address' : wide.address} (port ${wide.port}), which other computers can reach: bind servers to 127.0.0.1`)
    }
    timer = setTimeout(() => { void round() }, o.everyMs ?? WATCH_EVERY_MS)
  }
  void round()
  return { stop: () => { stopped = true; clearTimeout(timer) } }
}
