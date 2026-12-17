// The registry check-in's once-a-minute pass, run by the daemon (see lib/system/registry-checkin.ts
// for the rule: outbound only, nothing in a reply is acted on). Built from what the daemon already
// knows about this computer: its name, tailnet name and dashboard address. No agents, boards or transcripts.

import type { RosterOpts } from '../lib/bot/bot-roster.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { shortHostName, tailnetHostName } from '../lib/system/system-info.ts'
import {
  backoffMs, buildCheckin, dashboardUrl, readRecord, readRegistryConfig, sendCheckin, writeRecord,
  type CheckinComputer, type FetchLike,
} from '../lib/system/registry-checkin.ts'

export interface CheckinDeps {
  seeyouraiHome: string
  botsDir?: string
  hasSession: RosterOpts['hasSession']
  version: string
  /** The dashboard's port, for the default dashboard address. */
  port: number
  /** The clock (ms); a test passes its own. */
  now?: () => number
  fetch?: FetchLike
  computer?: () => Promise<Pick<CheckinComputer, 'name' | 'address'>>
  /** Where a change of state is said (once, not every minute). Never given the key. */
  report?: (line: string) => void
}

const warned = new Set<string>()
const toStderr = (line: string): void => void process.stderr.write(`${line}\n`)

/** One pass. Never throws. Returns whether a check-in was received (false too when off or backing off). */
export async function registryCheckin(d: CheckinDeps): Promise<boolean> {
  const report = d.report ?? toStderr
  try {
    const cfg = loadGlobalConfig(d.seeyouraiHome) // read each pass: no restart to turn it on or off
    const read = readRegistryConfig(cfg)
    if (read.state !== 'on') return false
    const now = (d.now ?? Date.now)()
    const rec = await readRecord(d.seeyouraiHome)
    if (rec.nextAt !== undefined && now < rec.nextAt) return false

    const who = await (d.computer ?? (async () => ({ name: await shortHostName(), address: await tailnetHostName() })))()
    const dash = dashboardUrl(cfg, who.address, d.port)
    if (dash.problem && !warned.has(dash.problem)) { warned.add(dash.problem); report(`daemon: registry check-in: ${dash.problem}`) }
    const sent = await sendCheckin(read.config, buildCheckin({ ...who, url: dash.url, version: d.version }), d.fetch)

    if (sent.received) {
      if (rec.failures > 0) report('daemon: registry check-in is working again')
      await writeRecord(d.seeyouraiHome, { lastOk: now, failures: 0 })
      return true
    }
    const failures = rec.failures + 1
    if (failures === 1) report(`daemon: registry check-in failed: ${sent.error}`)
    await writeRecord(d.seeyouraiHome, { ...(rec.lastOk !== undefined ? { lastOk: rec.lastOk } : {}), lastError: sent.error, failures, nextAt: now + backoffMs(failures) })
  } catch (err) {
    // Whatever went wrong, the daemon carries on. Only the kind of error is said, never its text.
    report(`daemon: registry check-in could not run (${err instanceof Error ? err.name : 'error'})`)
  }
  return false
}
