// systemd's default OOMPolicy=stop fails and restarts a whole unit when the kernel kills one process in it for memory,
// which cuts off every job there. Our templates say continue; units written before get it as a drop-in of our own.
//
// systemd-oomd is another guard: when memory is short it ends a whole cgroup, the one that makes the kernel reclaim the most. The
// dashboard says avoid, so it is taken only when nothing else is left. systemd-oomd heeds that from a user's unit when it watches that user's
// own user@<uid>.service, as it does by default on Ubuntu and Fedora. Not for an agent's unit: what grows there should be found.

import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { execCapture } from '../lib/core/proc.ts'
import { daemonUnit } from './daemon-unit.ts'
import { serviceFiles } from './service-file.ts'
import type { Exec } from './service-manager.ts'

const DROP_IN = 'seeyourai-oom.conf'
const POLICY = 'OOMPolicy=continue'
const AVOID = 'ManagedOOMPreference=avoid'
const text = (lines: string[]): string => `[Service]\n${lines.join('\n')}\n`
/** All this file ever wrote. The first is from before AVOID. */
const OURS = [text([POLICY]), text([AVOID]), text([POLICY, AVOID])]

export const oomDropIn = (unit: string): string => join(`${unit}.d`, DROP_IN)

/** Which of `lines` the unit, and every drop-in that applies to it but ours, leaves open. Throws when one cannot be read: then it is left alone. */
async function open(unit: string, lines: string[]): Promise<string[]> {
  // An owner's own drop-in may be for this unit, for every seeyourai-* unit, or for every service.
  const folders = [`${unit}.d`, join(dirname(unit), 'seeyourai-.service.d'), join(dirname(unit), 'service.d')]
  const files = [unit]
  for (const dir of folders.filter(d => existsSync(d))) files.push(...(await readdir(dir)).filter(f => f.endsWith('.conf')).map(f => join(dir, f)))
  const said = await Promise.all(files.filter(f => f !== oomDropIn(unit)).map(f => readFile(f, 'utf8')))
  return lines.filter(l => !said.some(t => new RegExp(`^\\s*${l.split('=')[0]}\\s*=`, 'm').test(t)))
}

/**
 * Gives this home's dashboard and agent units OOMPolicy=continue, and the dashboard's ManagedOOMPreference=avoid, where nothing
 * sets it, then has systemd read them again: a reload, never a restart. Linux only; never throws.
 */
export async function keepJobsOnOom(o: {
  seeyouraiHome: string
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  home?: string
  exec?: Exec
  say?: (line: string) => void
}): Promise<void> {
  const platform = o.platform ?? process.platform
  if (platform !== 'linux' || (process.env.SEEYOURAI_TEST_SANDBOX === '1' && (!o.home || !o.exec))) return
  const say = o.say ?? (line => process.stderr.write(line + '\n'))
  /** The units changed, with what their drop-in said before. */
  const written = new Map<string, string | null>()
  try {
    const home = o.home ?? homedir()
    const units: string[] = []
    const daemon = daemonUnit({ platform, home, env: { ...o.env ?? process.env, SEEYOURAI_HOME: o.seeyouraiHome } })
    if (daemon.whose === 'ours' && daemon.file) units.push(daemon.file)
    const dir = join(home, '.config', 'systemd', 'user')
    for (const { name } of (await readDeclared(botsDirOf(o.seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []) {
      for (const f of await serviceFiles(name, dir, '.service', { seeyouraiHome: o.seeyouraiHome, home })) if (f.whose === 'ours') units.push(f.path)
    }
    const failed: string[] = []
    for (const unit of units) {
      try {
        const file = oomDropIn(unit)
        const had = existsSync(file) ? await readFile(file, 'utf8') : null
        // Our file already there: only one from before AVOID gets it. One that says anything else is its owner's.
        if (had !== null && (unit !== daemon.file || had !== OURS[0])) continue
        const lines = had !== null ? [POLICY, ...await open(unit, [AVOID])] : await open(unit, unit === daemon.file ? [POLICY, AVOID] : [POLICY])
        if (!lines.length || text(lines) === had) continue
        await mkdir(`${unit}.d`, { recursive: true })
        await writeFile(file, text(lines), { mode: 0o644, flag: had === null ? 'wx' : 'w' })
        written.set(unit, had)
      } catch (e) {
        failed.push(`${unit}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (failed.length) say(`seeyourai: could not set what happens when memory runs out (${failed.join('; ')})`)
    if (!written.size) return
    const r = await (o.exec ?? (cmd => execCapture(cmd, { timeoutMs: 10_000 })))(['systemctl', '--user', 'daemon-reload'])
    if (r.code !== 0) throw new Error(`systemctl --user daemon-reload failed${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}`)
    say(`seeyourai: set what happens when memory runs out for ${[...written.keys()].join(', ')}: it ends one process or one job, not the service`)
  } catch (e) {
    // Taken back, so the next start tries again.
    for (const [unit, had] of written) await (had === null ? removeOomDropIn(unit) : writeFile(oomDropIn(unit), had)).catch(() => {})
    say(`seeyourai: could not set what happens when memory runs out (${e instanceof Error ? e.message : String(e)})`)
  }
}

/** Takes our drop-in away with its unit, when it still says just what was written here; its folder too, once empty. */
export async function removeOomDropIn(
  unit: string,
  fs: { readFile: (p: string) => Promise<string | null>; unlink: (p: string) => Promise<void>; rmdir: (p: string) => Promise<void> } = {
    readFile: p => readFile(p, 'utf8').catch(() => null),
    unlink: p => rm(p),
    rmdir: p => rmdir(p),
  },
): Promise<void> {
  const says = await fs.readFile(oomDropIn(unit))
  if (says === null || !OURS.includes(says)) return
  await fs.unlink(oomDropIn(unit))
  await fs.rmdir(`${unit}.d`).catch(() => {})
}
