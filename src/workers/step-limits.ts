// The limits on a command the worker runs in a sandbox of its own (a repo's setup step, setup-phase.ts, and its check,
// check-phase.ts): how many processes, how much CPU time, and its output taken line by line.

import { userProcessCount } from './sandbox-survivors.ts'
import { SETUP_BASH } from './setup-bwrap.ts'
import { cutAtWord } from './terminal-feed.ts'

/** More processes a step may start beyond what the user already has. */
export const STEP_MAX_PROCS = 512

/** The system's per-user process cap (kern.maxprocperuid on macOS), or null when it cannot be read. */
async function perUserProcCap(): Promise<number | null> {
  try {
    const p = Bun.spawn(['/usr/sbin/sysctl', '-n', 'kern.maxprocperuid'], { stdout: 'pipe', stderr: 'ignore' })
    const out = (await new Response(p.stdout).text()).trim()
    await p.exited
    return /^\d+$/.test(out) ? Number(out) : null
  } catch { return null }
}

/** Sets the process and CPU limits (never above the hard limits already in place), then runs the command: `$1` procs, `$2` CPU seconds, `$3` the command. */
const LIMITS = 'n=$1; h=$(ulimit -H -u); if [ "$h" != unlimited ] && [ "$n" -gt "$h" ]; then n=$h; fi; ulimit -u "$n" || exit 125; t=$2; h=$(ulimit -H -t); if [ "$h" != unlimited ] && [ "$t" -gt "$h" ]; then t=$h; fi; ulimit -t "$t" || exit 125; exec /bin/sh -c "$3"'

/**
 * `run` with limits it cannot raise: how many processes this user may have (what it has now plus STEP_MAX_PROCS: no fork storm)
 * and CPU seconds per process. Never more than three quarters of the system's per-user cap, so other agents can still start
 * processes; and when the count cannot be read, no step (never a guessed limit).
 */
export async function limitedCommand(run: string, cpuSec: number, count: () => Promise<number | null> = userProcessCount): Promise<{ ok: true; argv: string[] } | { ok: false; error: string }> {
  const procs = await count()
  if (procs === null) return { ok: false, error: 'could not count this user\'s processes to set its process limit' }
  const cap = await perUserProcCap()
  const limit = Math.min(procs + STEP_MAX_PROCS, cap === null ? Infinity : Math.floor(cap * 0.75))
  if (limit <= procs) return { ok: false, error: `this user already has ${procs} processes, too close to the system's limit of ${cap}` }
  // Debian's and Ubuntu's /bin/sh (dash) has no `ulimit -u`.
  return { ok: true, argv: [process.platform === 'linux' ? SETUP_BASH : '/bin/sh', '-c', LIMITS, 'sh', String(limit), String(cpuSec), run] }
}

/**
 * The end of an output, in bounded memory: at most `maxBytes` of text and `maxLines` lines (each line costs memory of its own),
 * a line cut at 4000 characters, never through a word (it is masked later). The oldest lines go first.
 */
export function tailLog(maxBytes: number, maxLines: number): { add(text: string): void; lines(): string[] } {
  let kept: { text: string; bytes: number }[] = []
  let from = 0 // the first line still kept: taking lines off the front one by one would move all the others each time
  let total = 0
  return {
    add: text => {
      // A cut line is copied: a part of a string keeps the whole string in memory.
      const l = text.length > 4000 ? Buffer.from(cutAtWord(text, 4000)).toString() : text
      const bytes = Buffer.byteLength(l) + 1
      kept.push({ text: l, bytes })
      total += bytes
      while (total > maxBytes || kept.length - from > maxLines) total -= kept[from++]!.bytes
      if (from > 1000 && from > kept.length / 2) { kept = kept.slice(from); from = 0 }
    },
    lines: () => kept.slice(from).map(k => k.text),
  }
}

/** Text in chunks to whole lines (a line with no end is cut at 64 KB, between two words when it has any). */
export function lineSplitter(line: (text: string) => void): { push(chunk: string): void; end(): void } {
  let part = ''
  return {
    push: chunk => {
      part += chunk
      let from = 0
      for (let nl: number; (nl = part.indexOf('\n', from)) >= 0; from = nl + 1) line(part.slice(from, nl))
      part = part.slice(from)
      if (part.length > 64 * 1024) {
        let i = part.length
        while (i > 0 && !/\s/.test(part[i - 1]!)) i--
        line(part.slice(0, i || part.length))
        part = i ? part.slice(i) : ''
      }
    },
    end: () => { if (part) line(part); part = '' },
  }
}
