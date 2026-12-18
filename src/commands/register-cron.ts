// The machine-level tick: `seeyourai tick` every minute. `tick` walks every declared bot,
// so what runs it does not change when bots do.
//
// On macOS it is a LaunchAgent (registerTick): writing the crontab there opens the
// "administer your computer" prompt, which a piped installer cannot answer, and it hangs.
// An install that had the crontab line loses it when the agent goes in, so the tick never
// runs twice. On Linux it is ONE managed crontab block (registerCron), written only when it
// changes. Not a systemd timer: a unit's cgroup would hold the tmux server a tick can start,
// and a user's units stop at logout unless linger is on; cron has neither problem.

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { xmlEscape as xml } from '../lib/core/xml.ts'
import { execCapture, type ExecResult } from '../lib/system/proc.ts'
import { serviceLoaded } from '../lib/system/service-manager.ts'
import { expand, real, serviceSays } from '../lib/system/service-file.ts'
import { toolDirs } from '../lib/system/tool-dirs.ts'

const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'

/** The tick's launchd label: one per account, like the dashboard's. */
export const TICK_LABEL = 'ai.seeyour.tick'

type Exec = (cmd: string[], opts?: { stdin?: string }) => Promise<ExecResult>

/** The folders of these tools, then `base`, without repeats. */
async function toolPath(tools: string[], base: string[]): Promise<string> {
  const dirs: string[] = []
  for (const tool of tools) {
    const r = await execCapture(['which', tool])
    const p = r.code === 0 ? r.stdout.trim() : ''
    if (p) dirs.push(dirname(p))
  }
  const all = [...dirs, ...base]
  return all.filter((d, i) => all.indexOf(d) === i).join(':')
}

// cron runs with a minimal PATH (typically /usr/bin:/bin) that has neither `bun` nor
// `tmux`, so the managed block sets one. Without it every tick dies with `bun: not found`.
// The usual tool folders follow (toolDirs), for a tool installed after the line was written.
export function resolveCronPath(): Promise<string> {
  return toolPath(['bun', 'tmux'], [...toolDirs(), '/usr/bin', '/bin'])
}

/** A LaunchAgent starts with a minimal PATH too; Homebrew's folders are where tmux usually is. */
export function resolveTickPath(): Promise<string> {
  return toolPath(['tmux', 'claude', 'bun'], [...toolDirs(), '/usr/bin', '/bin'])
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

/** The crontab without seeyourai's managed block; the same text when it has none. */
export function withoutCronBlock(existing: string): string {
  if (!existing.split('\n').includes(BEGIN)) return existing
  const out: string[] = []
  let inBlock = false
  for (const line of existing.split('\n')) {
    if (line === BEGIN) inBlock = true
    else if (inBlock && line === END) inBlock = false
    else if (!inBlock) out.push(line)
  }
  return out.join('\n')
}

/** seeyourai's tick block in a crontab: its lines, and the SEEYOURAI_HOME it sets (null = none,
 *  so the usual home). null = there is no block; 'unterminated' = it has no end marker. */
export function cronTickBlock(text: string): { lines: string[]; seeyouraiHome: string | null } | 'unterminated' | null {
  const lines = text.split('\n')
  const at = lines.indexOf(BEGIN)
  if (at < 0) return null
  const end = lines.indexOf(END, at)
  if (end < 0) return 'unterminated'
  const block = lines.slice(at, end + 1)
  const home = block.find(l => l.startsWith('SEEYOURAI_HOME='))
  return { lines: block, seeyouraiHome: home ? home.slice('SEEYOURAI_HOME='.length) : null }
}

/** The overrides this install runs with, as name and value; a cron job or LaunchAgent inherits none of your shell. */
export function tickEnv(env: Record<string, string | undefined>, home = homedir()): [string, string][] {
  return ['SEEYOURAI_HOME', 'SEEYOURAI_PORT', 'SEEYOURAI_APP_PORT', 'SEEYOURAI_TLS_PORT'].flatMap((k): [string, string][] => {
    const v = env[k]
    if (!v || (k === 'SEEYOURAI_HOME' && v === join(home, '.seeyourai'))) return []
    return [[k, v]]
  })
}

/** The same, as crontab lines. */
export function cronEnvLines(env: Record<string, string | undefined>, home = homedir()): string[] {
  return tickEnv(env, home).map(([k, v]) => `${k}=${v}`)
}

/** The current crontab; '' = there is none. Throws when it cannot be read, so nothing replaces entries we could not see. */
async function readCrontab(exec: Exec): Promise<string> {
  const r = await exec(['crontab', '-l'])
  // Only "you have none" is an empty crontab.
  if (r.code !== 0 && r.stderr.trim() && !/no crontab/i.test(r.stderr)) {
    throw new Error(`could not read your crontab, so it was left alone: ${r.stderr.trim()}`)
  }
  return r.code === 0 ? r.stdout : ''
}

async function writeCrontab(text: string, exec: Exec): Promise<void> {
  const r = await exec(['crontab', '-'], { stdin: `${text}\n` })
  if (r.code !== 0) throw new Error(`crontab was not changed (exit ${r.code})${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}`)
}

const defaultExec: Exec = (cmd, o) => execCapture(cmd, o)

export async function registerCron(
  harnessBinPath: string,
  opts: { cronPath?: string; env?: Record<string, string | undefined>; exec?: Exec } = {},
): Promise<string> {
  const exec = opts.exec ?? defaultExec
  const cronPath = opts.cronPath ?? (await resolveCronPath())
  const blockLines = [`PATH=${cronPath}`, ...cronEnvLines(opts.env ?? {}), `* * * * * ${harnessBinPath} tick`]
  const existing = await readCrontab(exec)
  const desired = buildDesiredCrontab(existing, blockLines)
  if (desired === existing) return 'crontab already current — no write'
  await writeCrontab(desired, exec)
  return `crontab updated (machine tick: ${harnessBinPath} tick)`
}

/** Where the tick's LaunchAgent goes: beside the dashboard's, with the same override. */
export function tickAgentPath(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  return join(env.SEEYOURAI_LAUNCHAGENTS || join(home, 'Library', 'LaunchAgents'), `${TICK_LABEL}.plist`)
}

/** The tick's LaunchAgent: `<bin> tick` at load and every 60 seconds. */
export function renderTickPlist(o: { bin: string; path: string; home: string; seeyouraiHome: string; env?: [string, string][] }): string {
  const log = join(o.seeyouraiHome, '.watchdog', 'tick.launchd.log')
  const vars: [string, string][] = [['PATH', o.path], ['HOME', o.home], ...(o.env ?? [])]
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${TICK_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(o.bin)}</string>
    <string>tick</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${vars.map(([k, v]) => `    <key>${xml(k)}</key>\n    <string>${xml(v)}</string>`).join('\n')}
  </dict>
  <!-- Interactive: without it macOS treats it as a daemon and holds back everything it starts
       (the agents and dashboard a tick starts) at the lowest priority, even when the CPU is idle. -->
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>RunAtLoad</key>
  <true/>
  <!-- What a tick starts in the background (an agent's tmux, a dashboard) outlives it, as under cron. -->
  <key>AbandonProcessGroup</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`
}

export interface TickOpts {
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  /** Where `~` is. */
  home?: string
  /** The PATH the tick runs with; default: where tmux, claude and bun are, and the usual folders. */
  path?: string
  exec?: Exec
  uid?: number
  /** Load it again even when its file is current: launchd can refuse a loaded job whose program file an update replaced. */
  reload?: boolean
  /** How long to wait before bootstrapping again after a bootout. */
  retryMs?: number
}

/**
 * Installs the every-minute tick for this machine: a LaunchAgent on macOS, the crontab
 * block elsewhere. On macOS a crontab block an earlier install wrote is taken out first;
 * if it cannot be, nothing is installed, since the tick would then run twice.
 */
export async function registerTick(bin: string, o: TickOpts = {}): Promise<string> {
  const platform = o.platform ?? process.platform
  const env = o.env ?? process.env
  const exec = o.exec ?? defaultExec
  if (platform !== 'darwin') return registerCron(bin, { cronPath: o.path, env, exec })
  // Tests never reach the account's own LaunchAgents.
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1' && !env.SEEYOURAI_LAUNCHAGENTS) throw new Error('test sandbox: no LaunchAgent is touched')

  const home = o.home ?? homedir()
  const file = tickAgentPath(env, home)
  const usual = join(home, '.seeyourai')
  const seeyouraiHome = env.SEEYOURAI_HOME ? expand(env.SEEYOURAI_HOME, home) : usual
  // One tick per account: another harness home's is not this one's to replace.
  if (existsSync(file)) {
    const says = serviceSays(file, 'SEEYOURAI_HOME', home)
    const theirs = says === undefined ? null : real(says === null ? usual : says)
    if (theirs !== null && theirs !== real(seeyouraiHome)) {
      throw new Error(`${file} is the tick of ${theirs}, not of ${seeyouraiHome}, and was left alone. One tick runs per account; to move it to this home, delete that file and run this again.`)
    }
  }

  const crontab = await readCrontab(exec)
  const without = withoutCronBlock(crontab)
  const fromCron = without !== crontab
  if (fromCron) {
    await writeCrontab(without, exec).catch(e => {
      throw new Error(`the crontab still has seeyourai's tick and could not be changed, so the LaunchAgent was not installed (it would tick twice): ${e instanceof Error ? e.message : String(e)}`)
    })
  }

  const text = renderTickPlist({ bin, path: o.path ?? (await resolveTickPath()), home, seeyouraiHome, env: tickEnv(env, home) })
  const current = (await readFile(file, 'utf8').catch(() => null)) === text
  if (!current) {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text, { mode: 0o644 })
  }
  await mkdir(join(seeyouraiHome, '.watchdog'), { recursive: true })
  const moved = fromCron ? '; the crontab line is gone' : ''
  if (env.SEEYOURAI_NO_LOAD === '1') return `LaunchAgent ${current ? 'already current' : 'written'}: ${file} (not loaded: SEEYOURAI_NO_LOAD=1)${moved}`

  const uid = o.uid ?? process.getuid?.() ?? 0
  const domain = `gui/${uid}`
  const loaded = await serviceLoaded({ manager: 'launchd', id: TICK_LABEL }, { uid, exec })
  if (current && loaded && !o.reload) return `LaunchAgent already current (machine tick: ${bin} tick)${moved}`
  if (loaded) await exec(['launchctl', 'bootout', `${domain}/${TICK_LABEL}`])
  let r = await exec(['launchctl', 'bootstrap', domain, file])
  // A bootout can still be finishing: once more, a moment later.
  if (r.code !== 0 && loaded) {
    await Bun.sleep(o.retryMs ?? 1000)
    r = await exec(['launchctl', 'bootstrap', domain, file])
  }
  if (r.code !== 0) throw new Error(`launchctl bootstrap ${domain} ${file} failed${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}; the tick is not running`)
  return `LaunchAgent loaded (machine tick: ${bin} tick, every minute; ${file})${moved}`
}
