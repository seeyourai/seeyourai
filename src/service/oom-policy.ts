// systemd's default OOMPolicy=stop fails and restarts a whole unit when the kernel kills one process in it for memory,
// which cuts off every job there. Our templates say continue; units written before get it as a drop-in of our own.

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
const TEXT = '[Service]\nOOMPolicy=continue\n'

export const oomDropIn = (unit: string): string => join(`${unit}.d`, DROP_IN)

/** Whether the unit, or a drop-in that applies to it, sets OOMPolicy already, or cannot be read: then it is left alone. */
async function decided(unit: string): Promise<boolean> {
  // An owner's own drop-in may be for this unit, for every seeyourai-* unit, or for every service.
  const folders = [`${unit}.d`, join(dirname(unit), 'seeyourai-.service.d'), join(dirname(unit), 'service.d')]
  const files = [unit]
  for (const dir of folders.filter(d => existsSync(d))) files.push(...(await readdir(dir)).filter(f => f.endsWith('.conf')).map(f => join(dir, f)))
  for (const f of files) if (/^\s*OOMPolicy\s*=/m.test(await readFile(f, 'utf8'))) return true
  return false
}

/**
 * Gives this home's dashboard and agent units OOMPolicy=continue where nothing sets it, then has systemd read them
 * again: a reload, never a restart. Linux only; never throws.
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
  const written: string[] = []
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
        // Our file already there, whatever it says now: nothing to write.
        if (existsSync(oomDropIn(unit)) || (await decided(unit))) continue
        await mkdir(`${unit}.d`, { recursive: true })
        await writeFile(oomDropIn(unit), TEXT, { mode: 0o644, flag: 'wx' })
        written.push(unit)
      } catch (e) {
        failed.push(`${unit}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (failed.length) say(`seeyourai: could not set OOMPolicy=continue (${failed.join('; ')})`)
    if (!written.length) return
    const r = await (o.exec ?? (cmd => execCapture(cmd, { timeoutMs: 10_000 })))(['systemctl', '--user', 'daemon-reload'])
    if (r.code !== 0) throw new Error(`systemctl --user daemon-reload failed${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}`)
    say(`seeyourai: set OOMPolicy=continue for ${written.join(', ')}, so running out of memory ends one process, not the service`)
  } catch (e) {
    // Taken back, so the next start tries again.
    for (const unit of written) await removeOomDropIn(unit).catch(() => {})
    say(`seeyourai: could not set OOMPolicy=continue (${e instanceof Error ? e.message : String(e)})`)
  }
}

/** Takes our drop-in away with its unit, when it still says just what was written; its folder too, once empty. */
export async function removeOomDropIn(
  unit: string,
  fs: { readFile: (p: string) => Promise<string | null>; unlink: (p: string) => Promise<void>; rmdir: (p: string) => Promise<void> } = {
    readFile: p => readFile(p, 'utf8').catch(() => null),
    unlink: p => rm(p),
    rmdir: p => rmdir(p),
  },
): Promise<void> {
  if ((await fs.readFile(oomDropIn(unit))) !== TEXT) return
  await fs.unlink(oomDropIn(unit))
  await fs.rmdir(`${unit}.d`).catch(() => {})
}
