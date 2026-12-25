// Which computer is which, and what it is called. Pure and import-free: the pages and the server read the same rules.
//
// A computer and a worker are one machine only by a stable id (the Tailscale node id), never by a name that looks alike.
// The name shown is the one the owner gave it (Rename), else the name they typed when enrolling it as a worker, else its
// own host name, else its address. It is words only: links, `agent@host`, mail and `--on` keep the old names.

export interface MachinePeer { nodeId?: string; name: string; ip?: string; self?: boolean }
export interface MachineWorker { nodeId?: string; name: string }

export function mergeWorkers<P extends { nodeId?: string }, W extends { nodeId?: string }>(peers: readonly P[], workers: readonly W[]): { computers: { peer: P; worker?: W }[]; loose: W[] } {
  const taken = new Set<W>()
  const computers = peers.map(peer => {
    const worker = peer.nodeId ? workers.find(w => w.nodeId === peer.nodeId && !taken.has(w)) : undefined
    if (worker) taken.add(worker)
    return worker ? { peer, worker } : { peer }
  })
  return { computers, loose: workers.filter(w => !taken.has(w)) }
}

/** The names the owner gave, by machine (`Machine.key`); '' = "go by the host name", over the name typed at enrolling. */
export type GivenNames = Readonly<Record<string, string>>

export interface Machine<P extends MachinePeer = MachinePeer, W extends MachineWorker = MachineWorker> {
  /** What its given name is kept under: the node id, else the worker's (or computer's) name. */
  key: string
  /** Its own name: the host name, else its address; a worker that is no listed computer has its worker name. */
  host: string
  /** What people see. */
  shown: string
  peer?: P
  worker?: W
}

const lower = (s: string): string => s.toLowerCase()

export function machines<P extends MachinePeer, W extends MachineWorker>(peers: readonly P[], workers: readonly W[], given: GivenNames = {}): Machine<P, W>[] {
  const make = (peer: P | undefined, worker: W | undefined): Machine<P, W> => {
    const nodeId = peer?.nodeId ?? worker?.nodeId
    const key = nodeId ? `node:${nodeId}` : worker ? `worker:${lower(worker.name)}` : `host:${lower(peer!.name)}`
    const host = peer ? peer.name || peer.ip || '' : worker!.name
    const own = Object.hasOwn(given, key) ? given[key]! : undefined
    const shown = own !== undefined ? own || host : worker && lower(worker.name) !== lower(host) ? worker.name : host
    return { key, host, shown, ...(peer ? { peer } : {}), ...(worker ? { worker } : {}) }
  }
  const m = mergeWorkers(peers, workers)
  return [...m.computers.map(c => make(c.peer, c.worker)), ...m.loose.map(w => make(undefined, w))]
}

/** The most characters of a given name. */
export const COMPUTER_NAME_MAX = 40

/** The machine a name means: a computer's own name first, then a worker's (as its page resolves it). */
export function findMachine<M extends Machine>(all: readonly M[], name: string): M | undefined {
  const n = lower(name)
  return all.find(m => m.peer && (lower(m.peer.name) === n || (n === 'this-computer' && m.peer.self))) ?? all.find(m => m.worker && lower(m.worker.name) === n)
}

/** A name the owner typed, ready to keep ('' = back to the host name), or the sentence that says why not. */
export function checkGivenName(all: readonly Machine[], of: Machine, typed: string): { name: string } | { error: string } {
  const name = typed.replace(/\s+/g, ' ').trim()
  if (/[\p{Cc}\p{Cf}]/u.test(name)) return { error: 'A name can only have characters you can see.' }
  if ([...name].length > COMPUTER_NAME_MAX) return { error: `Keep the name to ${COMPUTER_NAME_MAX} characters or fewer.` }
  if (/^this[ -]computer$/i.test(name)) return { error: `'${name}' is what a dashboard calls its own computer. Pick a different name.` }
  const would = lower(name || of.host)
  // A typed name may not be any name another computer goes by; going back to the host name only has to differ from what others are shown as.
  const taken = all.some(m => m.key !== of.key && (lower(m.shown) === would || (!!name && (lower(m.host) === would || lower(m.worker?.name ?? '') === would))))
  return taken ? { error: `Another computer already goes by '${name || of.host}'. Pick a different name.` } : { name }
}
