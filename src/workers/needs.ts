// What a job may say it needs of the computer it runs on (`job run --needs`), and which of those a computer meets. All of it
// is detected from what the computer reports about itself; a fact it does not report is "not known" and never guessed.
// No imports of Node: the dashboard uses it too.

export const JOB_NEEDS = ['browser', 'mac', 'linux', 'gpu', 'local-model'] as const
export type JobNeed = (typeof JOB_NEEDS)[number]

/** What is known of one computer. Absent = not known. */
export interface ComputerFacts {
  /** A usable headless browser (workers/browser-check.ts). */
  browser?: boolean
  /** Its operating system, as it reports it: `darwin` or `macOS`; `linux` or a distribution's name. */
  platform?: string
  /** A real graphics device (workers/gpu-check.ts). */
  gpu?: boolean
  /** Ollama is there with at least one model of its own. */
  localModel?: boolean
}

/** The words for a need, in a refusal. */
export const NEED_WORDS: Record<JobNeed, string> = {
  browser: 'a usable browser (Playwright\'s Chromium or chrome-headless-shell)',
  mac: 'macOS',
  linux: 'Linux',
  gpu: 'a graphics card (a real graphics device)',
  'local-model': 'a local model (Ollama with at least one model)',
}
/** How to give a computer what it lacks. */
export const NEED_FIX: Record<JobNeed, string> = {
  browser: 'install one on a worker (bunx playwright install chromium) and run the job again',
  mac: 'add a Mac as a worker',
  linux: 'add a Linux computer as a worker',
  gpu: 'add a computer with a graphics card as a worker (one on an older version does not report it: update it)',
  'local-model': 'install Ollama on a worker, pull a model and run the job again',
}

/** Workers report "macOS" or a distribution's name; this computer reports `darwin` or `linux`. */
export function osOf(platform: string | undefined): 'mac' | 'linux' | null {
  if (!platform) return null
  const p = platform.toLowerCase()
  if (p === 'darwin' || p === 'macos') return 'mac'
  return /^(win|freebsd|openbsd|netbsd|sunos|aix|android)/.test(p) ? null : 'linux'
}

export function meets(c: ComputerFacts, n: JobNeed): boolean {
  if (n === 'mac' || n === 'linux') return osOf(c.platform) === n
  return (n === 'browser' ? c.browser : n === 'gpu' ? c.gpu : c.localModel) === true
}

export const missingNeeds = (c: ComputerFacts, needs: readonly JobNeed[] = []): JobNeed[] => needs.filter(n => !meets(c, n))

/** Every need this computer meets: its words in `worker list` and on the Computers page. */
export const metNeeds = (c: ComputerFacts): JobNeed[] => JOB_NEEDS.filter(n => meets(c, n))

/** The facts in a worker's info report (workers/worker-commands.ts); none when it has not reported. */
export function factsOfInfo(info: {
  os?: { platform?: string }
  browser?: boolean
  gpu?: boolean
  aiSetup?: { tools: ReadonlyArray<{ id: string; models: readonly unknown[] }> }
} | null | undefined): ComputerFacts {
  if (!info) return {}
  return {
    ...(info.browser === true ? { browser: true } : {}),
    ...(info.os?.platform ? { platform: info.os.platform } : {}),
    ...(typeof info.gpu === 'boolean' ? { gpu: info.gpu } : {}),
    ...(info.aiSetup ? { localModel: info.aiSetup.tools.some(t => t.id === 'ollama' && t.models.length > 0) } : {}),
  }
}

/** What a job needs (`needs`: a comma list or an array, each one of JOB_NEEDS); none when absent. */
export function needsOf(raw: unknown): { ok: true; needs: JobNeed[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, needs: [] }
  const known = `known: ${JOB_NEEDS.join(', ')}`
  const list = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : null
  if (!list || list.length > JOB_NEEDS.length * 2) return { ok: false, error: `needs must be a comma list of known words (${known})` }
  const out: JobNeed[] = []
  for (const x of list) {
    const n = typeof x === 'string' ? x.trim().toLowerCase() : ''
    if (!(JOB_NEEDS as readonly string[]).includes(n)) return { ok: false, error: `unknown need '${typeof x === 'string' ? x.trim().slice(0, 40) : String(x)}' (${known})` }
    if (!out.includes(n as JobNeed)) out.push(n as JobNeed)
  }
  return { ok: true, needs: out }
}
