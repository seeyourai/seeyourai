// Where a job's setup step can run. ONE rule, used by the sandbox (which refuses the step) and by placement (which
// leaves such computers out), so the two cannot disagree.

/** macOS (sandbox-exec) and Linux (bwrap and socat, setup-bwrap.ts) workers run a setup step. A Linux worker that lacks what its sandbox needs says so itself (SETUP_REFUSAL). */
export const setupRunsOn = (platform: string): boolean => platform === 'darwin' || platform === 'linux'

/** What the sandbox says when it refuses a setup step on this computer; the missing piece follows it. */
export const SETUP_REFUSAL = 'a setup step cannot run in this computer\'s sandbox'

/** What a Linux worker of an older version says: a primary still reads it (job-setup-move.ts). */
export const OLD_SETUP_REFUSAL = 'a setup step runs only on macOS workers for now (the Linux sandbox does not yet close the Unix sockets a setup command could use to run things outside it)'

/** Placement's words for a computer passed over because it cannot run the setup step ("demo-other: its sandbox cannot run ..."). */
export const SETUP_SKIP_WORDS = "its sandbox cannot run this repo's setup step yet"
