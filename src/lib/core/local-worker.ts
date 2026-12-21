// The name jobs on this computer's own runner carry, and how a page shows it.

/** The worker name of this computer's own job runner (a valid worker name, never enrollable): jobs on the primary itself. */
export const LOCAL_WORKER = 'this-computer'
/** What a page calls the computer a job ran on. */
export const computerLabel = (worker: string): string => (worker === LOCAL_WORKER ? 'this computer' : worker)

/** Names no enrolled worker may take: the runner's own, and the words the CLI takes for it. */
export const RESERVED_WORKER_NAMES: readonly string[] = [LOCAL_WORKER, 'local', 'this']
