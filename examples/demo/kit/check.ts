// Nothing from this machine may reach the seed or a picture. What to look for is
// read from the machine at run time; there is no list of names in the repo.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { hostname, networkInterfaces, release, userInfo } from 'node:os'
import { join } from 'node:path'
import { die, HOST, IP, realHome, REPO } from './env.ts'
import { readDisk, readSpecs } from '../../../src/lib/insights/computer-insights.ts'
import { bytes } from '../../../src/ui/format.ts'
import { uptimeText } from '../../../src/ui/insights-rows.ts'

const run = (...cmd: string[]): string => {
  try { const p = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'ignore', timeout: 4000 }); return p.exitCode === 0 ? p.stdout.toString().trim() : '' } catch { return '' }
}

/** The product's own tool names (the "Runs on" choices, see RunsOnId in src/ui/api.ts) and the product name.
 *  An agent on a machine may be named like one; the tool name in a picture is not private. */
export const BUILT_IN_NAMES = ['claude', 'claude-code', 'claude-agent-sdk', 'antigravity', 'agy', 'grok', 'codex', 'ollama', 'seeyourai']

/** Drop the built-in names, and nothing else, from a list of values to look for. */
export const withoutBuiltIns = (values: string[]): string[] => values.filter(v => !BUILT_IN_NAMES.includes(v.trim().toLowerCase()))

function machineValues(): string[] {
  const u = userInfo(), v = new Set<string>([u.username, u.homedir, realHome, hostname(), hostname().split('.')[0]!])
  for (const c of [['id', '-F'], ['git', 'config', '--global', 'user.name'], ['git', 'config', '--global', 'user.email'], ['scutil', '--get', 'ComputerName'], ['scutil', '--get', 'LocalHostName']]) v.add(run(...c))
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (!a.internal) v.add(a.address)
  try {
    const ts = JSON.parse(run('tailscale', 'status', '--json') || '{}')
    v.add(ts.MagicDNSSuffix ?? '')
    for (const p of [ts.Self, ...Object.values(ts.Peer ?? {})] as any[]) if (p) {
      for (const s of [p.HostName, p.DNSName?.replace(/\.$/, ''), p.DNSName?.split('.')[0], ...(p.TailscaleIPs ?? [])]) v.add(s ?? '')
    }
  } catch { /* no tailscale */ }
  for (const b of run('sh', '-c', 'ls "$HOME/.seeyourai/bots" 2>/dev/null').split('\n')) if (b.endsWith('.env')) v.add(b.slice(0, -4))
  return withoutBuiltIns([...v].map(s => s.trim())).filter(s => s.length >= 4 && s !== HOST && !/^(localhost|demo|root|user|jokebot|samplebot|weatherbot)$/i.test(s))
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let cached: RegExp[] | null = null
const toPatterns = (values: string[]) => withoutBuiltIns(values).map(v => new RegExp(`(?<![\\w-])${esc(v)}(?![\\w-])`, 'i'))
const PRIVATE = /\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)\b/g

/** The problems in a piece of text, if any. */
export function leaks(text: string, values?: string[]): string[] {
  const patterns = values ? toPatterns(values) : (cached ??= toPatterns(machineValues()))
  const out = patterns.filter(p => p.test(text)).map(p => `matches this machine: ${p.exec(text)![0]}`)
  for (const m of text.match(PRIVATE) ?? []) if (m !== IP) out.push(`private address ${m}`)
  for (const m of text.match(/\/(Users|home)\/[\w.-]+/g) ?? []) if (m !== '/home/demo') out.push(`home path ${m}`)
  return [...new Set(out)]
}

/** Paths that must never show in a picture: a temp folder, a home folder, `~/` and a path, and the folders
 *  this run works in (`own`: the media output folder and its real path, whatever they are at run time).
 *  The invented demo home (/home/demo, ~/demo) is fine, and so are seeyourai's own install folder (~/.seeyourai/…) and its
 *  service files (~/Library/LaunchAgents/ai.seeyour.…, ~/.config/systemd/user/seeyourai-…) and installed program (~/bin/seeyourai), the same on every computer. A media stage can also identify paths in its own throwaway home. */
export function pathLeaks(text: string, own: string[] = [], isStagePath?: (path: string) => boolean): string[] {
  const out: string[] = []
  const add = (kind: string, m: string) => out.push(`${kind} ${m}`)
  for (const m of text.match(/\/(?:private\/)?(?:tmp|var\/folders)(?:\/[^\s"'<>)\]]*)?/gi) ?? []) add('temp path', m)
  for (const m of text.match(/\/(?:users|home)\/[\w.-]+/gi) ?? []) if (!/^\/home\/demo$/i.test(m)) add('home path', m)
  for (const m of text.match(/(?<![\w.~])~\/[\w.-][^\s"'<>)\]]*/g) ?? []) {
    if (!/^~\/(?:demo(?![\w.-])|\.seeyourai(?:\/|$)|Library\/LaunchAgents\/ai\.seeyour\.|\.config\/systemd\/user\/seeyourai-|bin\/seeyourai$)/i.test(m) && !isStagePath?.(m)) add('home path', m)
  }
  for (const o of own) {
    const d = o.replace(/\/+$/, '')
    if (d.length > 1 && text.toLowerCase().includes(d.toLowerCase())) add("this run's folder", d)
  }
  return [...new Set(out)]
}

/** What this computer says about its own hardware: what the Computers page prints from it. */
// osVersions: the system's version, and the kernel's, which a stage falls back to (its PATH has no sw_vers).
export interface RealHardware { os: string; osVersions: string[]; uptimeSec: number; diskTotalBytes: number | null }

/** Read from this machine, once. Tests pass their own values to hardwareLeaks instead. */
export async function realHardware(): Promise<RealHardware> {
  const [specs, disk] = await Promise.all([readSpecs(), readDisk()])
  return { os: specs.os, osVersions: [...new Set([specs.osVersion, release()])], uptimeSec: specs.uptimeSec, diskTotalBytes: disk?.totalBytes ?? null }
}

/** The page's own words for the real figures, as the Computers page formats them (ui/insights-rows.ts):
 *  "macOS 15.0 · up 3d 4h" (the uptime may have moved a few minutes since it was read) and "free of 494.0 GB". */
export function hardwareLeaks(text: string, real: RealHardware): string[] {
  const out: string[] = []
  for (const k of new Set([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map(m => uptimeText(Math.max(0, real.uptimeSec + m * 60))))) {
    for (const v of real.osVersions) {
      const line = `${real.os} ${v}`.trim() + ` · up ${k}`
      if (text.includes(line)) out.push(`the real OS version and uptime of this machine: ${line}`)
    }
  }
  // The free space moves while the pictures are taken; the size of the disk does not, so that is what is looked for.
  if (real.diskTotalBytes !== null && real.diskTotalBytes > 0) {
    const size = `free of ${bytes(real.diskTotalBytes)}`
    if (text.includes(size)) out.push(`the real disk of this machine: ${size}`)
  }
  return out
}

export function checkSeed(): void {
  const bad: string[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else for (const l of leaks(readFileSync(p, 'utf8'))) bad.push(`${p.slice(REPO.length + 1)}: ${l}`)
    }
  }
  walk(join(REPO, 'examples/demo/seed'))
  for (const l of leaks(readFileSync(join(REPO, 'examples/demo/shots.ts'), 'utf8'))) bad.push(`examples/demo/shots.ts: ${l}`)
  if (bad.length) die(`private data in the seed:\n  ${bad.join('\n  ')}`)
}
