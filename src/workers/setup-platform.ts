// Where a job's setup step can run. ONE rule, used by the sandbox (which refuses the step) and by placement (which
// leaves such computers out), so the two cannot disagree.

/** Only macOS workers run a setup step for now: the Linux sandbox does not yet close the Unix sockets a setup command could use to run things outside it. */
export const setupRunsOn = (platform: string): boolean => platform === 'darwin'

/** What the sandbox says when it refuses a setup step on this platform. */
export const SETUP_REFUSAL = 'a setup step runs only on macOS workers for now (the Linux sandbox does not yet close the Unix sockets a setup command could use to run things outside it)'

/** Placement's words for a computer passed over because it cannot run the setup step ("demo-linux: its sandbox cannot run ..."). */
export const SETUP_SKIP_WORDS = "its sandbox cannot run this repo's setup step yet"
