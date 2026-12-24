// A per-bot OS service from the template in src/templates/services/: it starts the bot at login and
// runs it again when it ends. Written once, never over another file; loading it is
// startBot's (bot-lifecycle.ts).

import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BOT_NAME_RE } from './name.ts'
import { execCapture, type ExecResult } from '../lib/core/proc.ts'
import { serviceFiles, removeOomDropIn, DAEMON_LABEL, DAEMON_UNIT } from '../service/index.ts'
import { xmlEscape as xml } from '../lib/core/xml.ts'
import { launcherOf } from '../lib/core/assets.ts'

export interface ServiceDeps {
  seeyouraiHome: string
  harnessDir: string
  platform?: NodeJS.Platform
  serviceDir?: string
  home?: string
  /** The seeyourai command the service runs. */
  launcher?: string
  exec?: (cmd: string[]) => Promise<ExecResult>
}

export function defaultServiceDir(platform: NodeJS.Platform = process.platform, home = homedir()): string {
  return platform === 'darwin' ? join(home, 'Library', 'LaunchAgents') : join(home, '.config', 'systemd', 'user')
}

const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
/** In a unit file: quoted, with systemd's own specifiers and variables off. */
const unit = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%')}"`

/** launchd label or systemd unit, and where its file goes. null = no service manager known here. */
export function serviceTarget(name: string, d: Pick<ServiceDeps, 'platform' | 'serviceDir' | 'home'>): { id: string; file: string } | null {
  const platform = d.platform ?? process.platform
  const dir = d.serviceDir ?? defaultServiceDir(platform, d.home)
  if (platform === 'darwin') return { id: `ai.seeyour.bot.${name}`, file: join(dir, `ai.seeyour.bot.${name}.plist`) }
  if (platform === 'linux') return { id: `seeyourai-${name}`, file: join(dir, `seeyourai-${name}.service`) }
  return null
}

export async function renderService(name: string, d: ServiceDeps): Promise<string> {
  if (!BOT_NAME_RE.test(name)) throw new Error(`not a name for a service: ${name}`)
  const mac = (d.platform ?? process.platform) === 'darwin'
  const usual = join(d.home ?? homedir(), '.seeyourai')
  const installed = join(d.seeyouraiHome, 'bin', 'seeyourai')
  const launcher = d.launcher ?? (existsSync(installed) ? installed : launcherOf(d.harnessDir))
  if (/[\x00-\x1f\x7f]/.test(launcher + d.seeyouraiHome)) throw new Error('its path has control characters')
  const other = d.seeyouraiHome !== usual
  const template = join(d.harnessDir, 'src', 'templates', 'services', ...(mac ? ['macos', 'ai.seeyour.bot.plist.example'] : ['linux', 'seeyourai.service.example']))
  let text = await readFile(template, 'utf8')
  const put = (from: string, to: string) => {
    if (text.split(from).length !== 2) throw new Error(`${template} is not the template this expects`)
    text = text.replace(from, () => to)
  }
  if (mac) {
    text = text.replace(/<!--[\s\S]*?-->\n/, '')
    if (launcher !== join(usual, 'bin', 'seeyourai')) put('exec "$HOME/.seeyourai/bin/seeyourai"', `exec ${xml(sh(launcher))}`)
    if (other) put('    <key>PATH</key>\n', `    <key>SEEYOURAI_HOME</key><string>${xml(d.seeyouraiHome)}</string>\n    <key>PATH</key>\n`)
  } else {
    text = text.replace(/^(#.*\n)+\n?/, '')
    if (launcher !== join(usual, 'bin', 'seeyourai')) put('ExecStart=%h/.seeyourai/bin/seeyourai', `ExecStart=${unit(launcher.replaceAll('$', '$$$$'))}`)
    if (other) put('[Service]\n', `[Service]\nEnvironment=${unit(`SEEYOURAI_HOME=${d.seeyouraiHome}`)}\n`)
  }
  return text.replaceAll('BOTNAME', name)
}

/** A plist as renderService wrote it before it set PATH (release 2026.12.4 and older). */
function withoutPath(plist: string): string {
  return plist.replace(
    /\n  <key>EnvironmentVariables<\/key>\n  <dict>\n(?: {4}(<key>SEEYOURAI_HOME<\/key><string>[^<]*<\/string>)\n)? {4}<key>PATH<\/key>\n {4}<string>[^<]*<\/string>\n  <\/dict>\n/,
    (_, home?: string) => (home ? `\n  <key>EnvironmentVariables</key>\n  <dict>${home}</dict>\n` : ''),
  )
}

/** A plist as renderService wrote it before it set ProcessType (release 2026.12.134 and older). */
function withoutProcessType(plist: string): string {
  return plist.replace(/\n {2}<!-- Interactive:[^\n]*-->\n {2}<key>ProcessType<\/key>\n {2}<string>Interactive<\/string>\n/, '')
}

/** A unit as renderService wrote it before it set OOMPolicy. */
function withoutOomPolicy(unit: string): string {
  return unit.replace(/\n# [^\n]*\nOOMPolicy=continue(?=\n)/, '')
}

/** Writes the bot's service file (Linux: and enables it). Returns the file. */
export async function addService(name: string, d: ServiceDeps): Promise<string> {
  const platform = d.platform ?? process.platform
  const target = serviceTarget(name, d)
  if (!target) throw new Error('this system has no service manager that is known here')
  if (target.id === DAEMON_LABEL || target.id === DAEMON_UNIT) throw new Error(`the dashboard's own service is called ${target.id}`)
  const dir = join(target.file, '..')
  const [has] = await serviceFiles(name, dir, platform === 'darwin' ? '.plist' : '.service', d)
  if (has) throw new Error(`${has.path} already starts it`)
  const text = await renderService(name, d)
  await mkdir(dir, { recursive: true })
  await writeFile(target.file, text, { mode: 0o644, flag: 'wx' }).catch(e => {
    throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? new Error(`${target.file} already exists`) : e
  })
  if (platform === 'linux') {
    for (const cmd of [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', target.id]]) {
      const r = await (d.exec ?? execCapture)(cmd)
      if (r.code === 0) continue
      await rm(target.file, { force: true })
      throw new Error(`${cmd.join(' ')}${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}`)
    }
  }
  return target.file
}

/** Deletes the service file of a stopped bot, only when it is exactly what addService writes. */
export async function removeOwnService(name: string, d: ServiceDeps): Promise<string | null> {
  const target = serviceTarget(name, d)
  if (!target) return null
  const ours = await renderService(name, d).catch(() => null)
  const text = await readFile(target.file, 'utf8').catch(() => null)
  if (ours === null || text === null) return null
  const untyped = withoutProcessType(ours)
  if (![ours, untyped, withoutPath(untyped), withoutOomPolicy(ours)].includes(text)) return null
  const linux = (d.platform ?? process.platform) === 'linux'
  if (linux) await (d.exec ?? execCapture)(['systemctl', '--user', 'disable', target.id])
  await rm(target.file)
  if (linux) await removeOomDropIn(target.file)
  if (linux) await (d.exec ?? execCapture)(['systemctl', '--user', 'daemon-reload'])
  return target.file
}

/** Puts away an unloaded service of a bot that is being removed: deleted when it is just
 *  what addService writes, else renamed, so that nothing loads it. Says which. */
export async function retireService(name: string, s: { id: string; file: string }, d: ServiceDeps): Promise<string> {
  if (serviceTarget(name, d)?.file === s.file && (await removeOwnService(name, d))) return `Removed ${s.file}.`
  const linux = (d.platform ?? process.platform) === 'linux'
  if (linux) await (d.exec ?? execCapture)(['systemctl', '--user', 'disable', s.id])
  let to = `${s.file}.removed`
  for (let n = 2; existsSync(to); n++) to = `${s.file}.removed-${n}`
  await rename(s.file, to)
  if (linux) await removeOomDropIn(s.file)
  if (linux) await (d.exec ?? execCapture)(['systemctl', '--user', 'daemon-reload'])
  return `Its service file is not as seeyourai writes it, so it was kept, as ${to}. Nothing loads it under that name.`
}
