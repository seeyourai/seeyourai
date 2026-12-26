// Shared info gathering for print-config, the restart ping and info.

import { execCapture, commandExists } from '../core/proc.ts'
import { tailscaleCommand } from './tailscale.ts'
import { headSha } from '../core/git.ts'
import { parseEnvFile } from '../core/env-file.ts'
import { botEnvPath, botsDirOf } from '../core/declared.ts'
import { modelOf } from '../../agent-settings/launch.ts'
import { channelsOf } from '../../channels/command.ts'

export interface SystemInfo {
  osName: string
  kernelVersion: string
  processor: string
  memTotal: string
}

export async function bhSystemInfo(): Promise<SystemInfo> {
  const platform = process.platform
  if (platform === 'darwin') {
    const [kernel, cpuBrand, memBytes] = await Promise.all([
      execCapture(['uname', '-r']),
      execCapture(['sysctl', '-n', 'machdep.cpu.brand_string']),
      execCapture(['sysctl', '-n', 'hw.memsize']),
    ])
    const processor = (cpuBrand.stdout.match(/.*M(\d).*/)?.[1] && `M${cpuBrand.stdout.match(/.*M(\d).*/)![1]}`) || cpuBrand.stdout
    const bytes = parseInt(memBytes.stdout, 10)
    const memTotal = Number.isFinite(bytes) ? `${Math.round(bytes / 1024 / 1024 / 1024)}GB` : '?'
    return { osName: 'macOS', kernelVersion: kernel.stdout || '?', processor: processor || '?', memTotal }
  }
  if (platform === 'linux') {
    const [kernel, cpuinfo, free] = await Promise.all([
      execCapture(['uname', '-r']),
      execCapture(['sh', '-c', "grep -m1 'model name' /proc/cpuinfo"]),
      execCapture(['sh', '-c', "free -h | awk '/^Mem:/{print $2}'"]),
    ])
    const processor = cpuinfo.stdout.split(':')[1]?.trim() || '?'
    return { osName: 'Linux', kernelVersion: kernel.stdout || '?', processor, memTotal: free.stdout || '?' }
  }
  const [sysname, kernel, arch] = await Promise.all([
    execCapture(['uname', '-s']),
    execCapture(['uname', '-r']),
    execCapture(['uname', '-m']),
  ])
  return { osName: sysname.stdout || '?', kernelVersion: kernel.stdout || '?', processor: arch.stdout || '?', memTotal: '?' }
}

export interface NetworkInfo {
  hostname: string
  lanIp: string
  tailscaleIp: string
}

// IPv4 addresses from `ip -o -4 addr show` ("inet 192.168.1.5/24 brd ...": only the token
// after `inet`, or the broadcast address counts as a host), BSD/macOS `ifconfig` ("inet
// 192.168.1.5 netmask"), old Linux `ifconfig` ("inet addr:192.168.1.5") or `hostname -I`
// (a bare list).
export function parseInetAddrs(text: string): string[] {
  const tokens = text.split(/\s+/)
  const clean = (t: string) => t.replace(/^addr:/, '').replace(/\/\d+$/, '')
  const isV4 = (t: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(t)
  const out: string[] = []
  if (tokens.includes('inet')) {
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i] === 'inet') {
        const addr = clean(tokens[i + 1] ?? '')
        if (isV4(addr)) out.push(addr)
      }
    }
  } else {
    for (const t of tokens) {
      const addr = clean(t)
      if (isV4(addr)) out.push(addr)
    }
  }
  return out
}

/** 169.254.0.0/16: what a port gives itself with no network. No other device can open it. */
export const isLinkLocal = (ip: string): boolean => ip.startsWith('169.254.')

export async function bhNetworkInfo(): Promise<NetworkInfo> {
  const hn = await execCapture(['hostname'])

  // Modern Linux has `ip` and no `ifconfig`; macOS/BSD only have `ifconfig`. Never throws:
  // a missing tool gives "?" instead of crashing the banner or the restart ping.
  const candidates =
    process.platform === 'darwin'
      ? [['ifconfig'], ['ip', '-o', '-4', 'addr', 'show'], ['hostname', '-I']]
      : [['ip', '-o', '-4', 'addr', 'show'], ['ifconfig'], ['hostname', '-I']]

  let inetAddrs: string[] = []
  for (const cmd of candidates) {
    const bin = cmd[0]
    if (!bin || !commandExists(bin)) continue
    const res = await execCapture(cmd)
    if (res.code === 0 && res.stdout) {
      inetAddrs = parseInetAddrs(res.stdout)
      if (inetAddrs.length) break
    }
  }

  // 100.64.0.0/10 is Tailscale's range; the first other address is the LAN one, never a link-local one.
  const lanIp = inetAddrs.find(ip => ip !== '127.0.0.1' && !ip.startsWith('100.') && !isLinkLocal(ip)) || '?'
  const tailscaleIp = inetAddrs.find(ip => ip.startsWith('100.')) || '?'
  return { hostname: hn.stdout || '?', lanIp, tailscaleIp }
}

// The name another device should use to REACH this computer: the full tailnet DNS name, else the
// tailnet IP, the LAN IP, `localhost`. (shortHostName() is a short label and may not resolve.)
let cachedTailnetName: string | null = null
/** This computer's full tailnet DNS name, or null when Tailscale is not here. Cached once found. */
export async function tailnetHostName(): Promise<string | null> {
  if (cachedTailnetName !== null) return cachedTailnetName
  try {
    const ts = tailscaleCommand()
    if (ts) {
      const r = await execCapture([...ts, 'status', '--json'])
      if (r.code === 0 && r.stdout) {
        const self = (JSON.parse(r.stdout) as { Self?: { DNSName?: string } }).Self
        const dns = String(self?.DNSName ?? '').replace(/\.$/, '')
        if (dns) return (cachedTailnetName = dns)
      }
    }
  } catch {
    // not on a tailnet
  }
  return null
}

let cachedPublicHost: string | null = null
export async function publicHostName(): Promise<string> {
  if (cachedPublicHost !== null) return cachedPublicHost
  const dns = await tailnetHostName()
  if (dns) return (cachedPublicHost = dns)
  const net = await bhNetworkInfo()
  const addr = [net.tailscaleIp, net.lanIp].find(a => a && a !== '?')
  return (cachedPublicHost = addr || String(net.hostname).split('.')[0] || 'localhost')
}

// The `<host>` of a `<bot>@<host>` mail address: the Tailscale device name, else the OS
// hostname. Cached: it shells out to tailscale, so never call it on a hot path.
let cachedShortHost: string | null = null
export async function shortHostName(): Promise<string> {
  if (cachedShortHost !== null) return cachedShortHost
  try {
    const ts = tailscaleCommand()
    if (ts) {
      const r = await execCapture([...ts, 'status', '--json'])
      if (r.code === 0 && r.stdout) {
        const self = (JSON.parse(r.stdout) as { Self?: { DNSName?: string; HostName?: string } }).Self
        const name = String(self?.DNSName ?? '').split('.')[0] || String(self?.HostName ?? '')
        if (name) return (cachedShortHost = name)
      }
    }
  } catch {
    // fall through to the OS hostname
  }
  const hn = (await bhNetworkInfo()).hostname
  return (cachedShortHost = String(hn).split('.')[0] || 'localhost')
}

export interface BotHeadModelChannels {
  headSha: string
  model: string
  channels: string
}

// --model and every channel (plugin: and server:, from --channels or the development flag) from the bot's BOT_CMD, and BOT_DIR's HEAD.
export async function bhBotHeadModelChannels(
  botDir: string,
  botName: string,
  seeyouraiHome: string,
  claudeModelEnv?: string,
): Promise<BotHeadModelChannels> {
  const head = await headSha(botDir)
  const envPath = botEnvPath(botsDirOf(seeyouraiHome), botName)
  const botEnvFile = Bun.file(envPath)
  let botCmd = ''
  if (await botEnvFile.exists()) {
    botCmd = parseEnvFile(await botEnvFile.text()).BOT_CMD || ''
  }

  // The editor quotes a value like 'opus[1m]' (quoteArg in ui/views/BotPage.tsx): cmdArgs takes the quotes off.
  const model = claudeModelEnv || modelOf(botCmd) || 'system-default'
  const channels = channelsOf(botCmd).join(', ') || '(none)'

  return { headSha: head || '?', model, channels }
}
