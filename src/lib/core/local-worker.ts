// The name jobs on this computer's own runner carry, and how a page shows it.

/** The worker name of this computer's own job runner (a valid worker name, never enrollable): jobs on the primary itself. */
export const LOCAL_WORKER = 'this-computer'
/** A Claude cloud account as a computer (workers/cloud): `cloud.<account>`. An enrolled worker's name can hold no dot, so they never clash. */
export const CLOUD_PREFIX = 'cloud.'
export const isCloudWorker = (worker: string): boolean => worker.startsWith(CLOUD_PREFIX)
/** What the owner calls their cloud accounts (the plan's email, say), by worker name. Whoever reads the accounts sets it: cloud/accounts.ts here, a page from the answers that carry it (ui/api.ts). */
let cloudLabels = new Map<string, string>()
const labelWatchers = new Set<() => void>()
export const setCloudLabels = (labels: Readonly<Record<string, string>>): void => {
  const before = cloudLabelsKey()
  cloudLabels = new Map(Object.entries(labels))
  if (cloudLabelsKey() !== before) for (const tell of labelWatchers) tell()
}
/** The names computers are shown by (ui/computer-merge.ts shownNames), by every name each goes by, lower-cased. */
let computerNames: { byWorker: Readonly<Record<string, string>>; byHost: Readonly<Record<string, string>> } = { byWorker: {}, byHost: {} }
export const setComputerNames = (names: typeof computerNames): void => {
  const before = cloudLabelsKey()
  computerNames = names
  if (cloudLabelsKey() !== before) for (const tell of labelWatchers) tell()
}
const named = (of: Readonly<Record<string, string>>, name: string): string => (Object.hasOwn(of, name.toLowerCase()) ? of[name.toLowerCase()]! : name)
/** What a page calls another computer, by its own name (an agent's `@host`). */
export const hostLabel = (host: string): string => named(computerNames.byHost, host)
/** The labels as one string, and a call when they change: for what is drawn before the answer that carries them. */
export const cloudLabelsKey = (): string => JSON.stringify([...cloudLabels, computerNames])
export const onCloudLabels = (tell: () => void): (() => void) => { labelWatchers.add(tell); return () => { labelWatchers.delete(tell) } }
/** What a page calls the computer a job ran on (a worker's name). */
export const computerLabel = (worker: string): string => (worker === LOCAL_WORKER ? 'this computer' : isCloudWorker(worker) ? `Claude cloud · ${cloudLabels.get(worker) ?? worker.slice(CLOUD_PREFIX.length)}` : named(computerNames.byWorker, worker))

/** Names no enrolled worker may take: the runner's own, and the words the CLI takes for it. */
export const RESERVED_WORKER_NAMES: readonly string[] = [LOCAL_WORKER, 'local', 'this']

/** The most local jobs at once: the highest the owner can set, and what "not set" means. */
export const MAX_LOCAL_AT_ONCE = 16

/** The setting in words, for the page and the CLI. The count is said only when the owner lowered it. */
export const localShareWords = (s: { memoryPct: number; cpuPct: number; maxAtOnce?: number }): string =>
  `Auto: ${s.maxAtOnce !== undefined && s.maxAtOnce < MAX_LOCAL_AT_ONCE ? `at most ${s.maxAtOnce} at once, ` : ''}up to ${s.memoryPct}% memory, ${s.cpuPct}% CPU`

// Switched off for jobs (workers/switched-off.ts): the words, for the server, the terminal and the pages.

/** Why a waiting job that names a switched-off computer has not started. */
export const switchedOffWords = (worker: string): string => `${computerLabel(worker)} is switched off. It starts when the owner switches it on again`
/** The same for one the router placed: it may move. */
export const switchedOffMovableWords = (worker: string): string => `${computerLabel(worker)} is switched off. It goes to another computer when one has room`
/** Why no clone starts there. */
export const switchedOffCloneWords = (worker: string): string => `${computerLabel(worker)} is switched off: no clone starts there until the owner switches it on again`

/** "Off: takes no jobs · 2 still running". `clones`: this computer's own, where off says clones too (a worker and an account have no other kind of off). */
export const offWords = (running: number, clones = false): string => `Off: takes no jobs${clones ? ' or clones' : ''}${running ? ` · ${running} still running` : ''}`
/** This computer with jobs off, but never switched off in full: clones start here as before. */
export const JOBS_OFF_CLONES_WORDS = 'Takes no jobs; clones can start here'
