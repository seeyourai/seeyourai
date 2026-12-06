// The registry check-in's once-a-minute pass, run by the daemon (see lib/system/registry-checkin.ts
// for the rule: outbound only, nothing in a reply is acted on). Built from what the daemon already
// has: the bot list, whether each session is up, and each board's task files. No transcripts.

import { botRoster, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { loadBoard } from '../lib/bot/board.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { shortHostName, tailnetHostName } from '../lib/system/system-info.ts'
import {
  backoffMs, buildCheckin, dashboardUrl, readRecord, readRegistryConfig, readShare, sendCheckin, writeRecord,
  type CheckinComputer, type FetchLike,
} from '../lib/system/registry-checkin.ts'

export interface CheckinDeps {
  seeyouraiHome: string
  botsDir?: string
  hasSession: RosterOpts['hasSession']
  version: string
  /** The board reader; a test passes its own to see it is not called. */
  board?: typeof loadBoard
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

    // Bots and boards are not even looked at unless the operator opted in.
    let bots: Parameters<typeof buildCheckin>[1] = null
    if (readShare(cfg).queue) {
      const read = d.board ?? loadBoard
      const roster = await botRoster({ botsDir: d.botsDir, seeyouraiHome: d.seeyouraiHome, includeDeclared: true, hasSession: d.hasSession })
      bots = await Promise.all(roster.map(async b => ({ name: b.name, up: b.running, board: await read(b.dir) })))
    }
    const who = await (d.computer ?? (async () => ({ name: await shortHostName(), address: await tailnetHostName() })))()
    const dash = dashboardUrl(cfg, who.address, d.port)
    if (dash.problem && !warned.has(dash.problem)) { warned.add(dash.problem); report(`daemon: registry check-in: ${dash.problem}`) }
    const sent = await sendCheckin(read.config, buildCheckin({ ...who, url: dash.url, version: d.version }, bots), d.fetch)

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
