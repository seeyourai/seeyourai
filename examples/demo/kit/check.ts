// Nothing from this machine may reach the seed or a picture. What to look for is
// read from the machine at run time; there is no list of names in the repo.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { hostname, networkInterfaces, userInfo } from 'node:os'
import { join } from 'node:path'
import { die, HOST, IP, realHome, REPO } from './env.ts'

const run = (...cmd: string[]): string => {
  try { const p = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'ignore', timeout: 4000 }); return p.exitCode === 0 ? p.stdout.toString().trim() : '' } catch { return '' }
}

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
  return [...v].map(s => s.trim()).filter(s => s.length >= 4 && s !== HOST && !/^(localhost|demo|root|user|jokebot|samplebot|weatherbot)$/i.test(s))
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let patterns: RegExp[] | null = null
const PRIVATE = /\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)\b/g

/** The problems in a piece of text, if any. */
export function leaks(text: string): string[] {
  patterns ??= machineValues().map(v => new RegExp(`(?<![\\w-])${esc(v)}(?![\\w-])`, 'i'))
  const out = patterns.filter(p => p.test(text)).map(p => `matches this machine: ${p.exec(text)![0]}`)
  for (const m of text.match(PRIVATE) ?? []) if (m !== IP) out.push(`private address ${m}`)
  for (const m of text.match(/\/(Users|home)\/[\w.-]+/g) ?? []) out.push(`home path ${m}`)
  return [...new Set(out)]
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
