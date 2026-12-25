// The name jobs on this computer's own runner carry, and how a page shows it.

/** The worker name of this computer's own job runner (a valid worker name, never enrollable): jobs on the primary itself. */
export const LOCAL_WORKER = 'this-computer'
/** A Claude cloud account as a computer (workers/cloud): `cloud.<account>`. An enrolled worker's name can hold no dot, so they never clash. */
export const CLOUD_PREFIX = 'cloud.'
export const isCloudWorker = (worker: string): boolean => worker.startsWith(CLOUD_PREFIX)
/** What a page calls the computer a job ran on. */
export const computerLabel = (worker: string): string => (worker === LOCAL_WORKER ? 'this computer' : isCloudWorker(worker) ? `Claude cloud (${worker.slice(CLOUD_PREFIX.length)})` : worker)

/** Names no enrolled worker may take: the runner's own, and the words the CLI takes for it. */
export const RESERVED_WORKER_NAMES: readonly string[] = [LOCAL_WORKER, 'local', 'this']

/** The most local jobs at once: the highest the owner can set, and what "not set" means. */
export const MAX_LOCAL_AT_ONCE = 16

/** The setting in words, for the page and the CLI. The count is said only when the owner lowered it. */
export const localShareWords = (s: { memoryPct: number; cpuPct: number; maxAtOnce?: number }): string =>
  `Auto: ${s.maxAtOnce !== undefined && s.maxAtOnce < MAX_LOCAL_AT_ONCE ? `at most ${s.maxAtOnce} at once, ` : ''}up to ${s.memoryPct}% memory, ${s.cpuPct}% CPU`
