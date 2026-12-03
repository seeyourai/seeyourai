// Installs ONE machine-level cron line: `seeyourai tick` every minute. `tick` walks every
// declared bot, so the crontab does not change when bots do. It writes only when the line
// changes: on macOS a crontab write can open the "administer your computer" prompt again.

import { execCapture } from '../lib/system/proc.ts'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'

// cron runs with a minimal PATH (typically /usr/bin:/bin) that has neither `bun` nor
// `tmux`, so the managed block sets one. Without it every tick dies with `bun: not found`.
export async function resolveCronPath(): Promise<string> {
  const dirs: string[] = []
  for (const tool of ['bun', 'tmux']) {
    const r = await execCapture(['which', tool])
    const p = r.code === 0 ? r.stdout.trim() : ''
    if (p) {
      const d = dirname(p)
      if (!dirs.includes(d)) dirs.push(d)
    }
  }
  const all = [...dirs, '/usr/local/bin', '/usr/bin', '/bin']
  return all.filter((d, i) => all.indexOf(d) === i).join(':')
}

function buildDesiredCrontab(existing: string, blockLines: string[]): string {
  if (existing === '') {
    return [BEGIN, ...blockLines, END].join('\n')
  }

  const lines = existing.split('\n')
  const out: string[] = []
  let inBlock = false
  let found = false

  for (const line of lines) {
    if (line === BEGIN) {
      out.push(BEGIN, ...blockLines)
      inBlock = true
      found = true
      continue
    }
    if (line === END && inBlock) {
      out.push(END)
      inBlock = false
      continue
    }
    if (inBlock) continue
    out.push(line)
  }

  if (!found) out.push(BEGIN, ...blockLines, END)

  return out.join('\n')
}

/** Overrides this install runs with; a cron job inherits none of your shell. */
export function cronEnvLines(env: Record<string, string | undefined>, home = homedir()): string[] {
  return ['SEEYOURAI_HOME', 'SEEYOURAI_PORT', 'SEEYOURAI_APP_PORT', 'SEEYOURAI_TLS_PORT'].flatMap(k => {
    const v = env[k]
    if (!v || (k === 'SEEYOURAI_HOME' && v === join(home, '.seeyourai'))) return []
    return [`${k}=${v}`]
  })
}

export async function registerCron(
  harnessBinPath: string,
  opts: { cronPath?: string; env?: Record<string, string | undefined> } = {},
): Promise<string> {
  const cronPath = opts.cronPath ?? (await resolveCronPath())
  const blockLines = [`PATH=${cronPath}`, ...cronEnvLines(opts.env ?? {}), `* * * * * ${harnessBinPath} tick`]

  const existingResult = await execCapture(['crontab', '-l'])
  // Only "you have none" is an empty crontab. Any other failure would make the
  // write below replace entries we could not read.
  if (existingResult.code !== 0 && existingResult.stderr.trim() && !/no crontab/i.test(existingResult.stderr)) {
    throw new Error(`could not read your crontab, so it was left alone: ${existingResult.stderr.trim()}`)
  }
  const existing = existingResult.code === 0 ? existingResult.stdout : ''

  const desired = buildDesiredCrontab(existing, blockLines)

  if (desired === existing) {
    return 'crontab already current — no write'
  }

  const proc = Bun.spawn(['crontab', '-'], {
    stdin: new TextEncoder().encode(`${desired}\n`),
    env: process.env as Record<string, string | undefined>,
    stdout: 'ignore',
    stderr: 'pipe',
  })
  const stderr = await new Response(proc.stderr).text()
  const code = await proc.exited
  if (code !== 0) throw new Error(`crontab was not changed (exit ${code})${stderr.trim() ? `: ${stderr.trim()}` : ''}`)

  return `crontab updated (machine tick: ${harnessBinPath} tick)`
}
