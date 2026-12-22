import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mailHistory } from '../mail/index.ts'
import { authDir, localTailnet, type Tailnet, trustComputersAlreadyInUse } from '../access/index.ts'
import { readBrain, runMigrations, type Migration, type MigrationContext, type MigrationResult } from '../lib/core/migrations.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { assets } from '../lib/core/assets.ts'
import { ownerHere, ownerOf } from '../owner/index.ts'
import { tailscaleCommand } from '../lib/system/tailscale.ts'

export { mailHistory } from '../mail/index.ts'

const ID = '004-mail-trusted-computers'
const ALERTED = 'mail-trust-alerted.json'

/** Send the owner one alert (the operator channel); false when there is no channel. */
export type OwnerAlert = (home: string, message: string) => Promise<boolean>

const operatorAlert: OwnerAlert = async (home, message) => {
  const ctx = await ownerHere(home, assets().root()).speaker()
  if (!ctx) return false
  await ownerOf(ctx).tell(message)
  return true
}

/**
 * Tell the owner which computers that mailed here (or were mailed) are refused from now on, and how to
 * let one in. Once per computer, ever: the names told are kept in <home>/mail-trust-alerted.json.
 */
export async function alertUntrusted(home: string, names: string[], send: OwnerAlert = operatorAlert): Promise<void> {
  const file = join(home, ALERTED)
  let told: string[] = []
  try {
    const j = JSON.parse(await readFile(file, 'utf8')) as { told?: unknown }
    if (Array.isArray(j.told)) told = j.told.filter((x): x is string => typeof x === 'string')
  } catch { /* none yet */ }
  const fresh = names.filter(n => !told.includes(n))
  if (!fresh.length) return
  const message = `⚠️ seeyourai: mail from ${fresh.join(', ')} is refused on this computer from now on: ${fresh.length === 1 ? 'it is' : 'they are'} not on its list of trusted computers. If ${fresh.length === 1 ? 'it is' : 'they are'} yours, let ${fresh.length === 1 ? 'it' : 'each one'} in here: ${fresh.map(n => `seeyourai auth hosts add ${n}`).join(' ; ')}`
  if (!(await send(home, message).catch(() => false))) console.error(`mail: ${message} (no alert channel to tell the owner)`)
  await writeFileAtomic(file, JSON.stringify({ told: [...told, ...fresh] }, null, 2) + '\n')
}

/** Tests pass their own tailnet (and alert). */
export function mailTrustedComputersWith(tailnet: Tailnet, tailscaleHere: () => boolean, send: OwnerAlert = operatorAlert): Migration {
  const go = async (ctx: MigrationContext, dry: boolean) =>
    trustComputersAlreadyInUse(authDir(ctx.home), await mailHistory(ctx.home), {
      tailnet, tailscaleHere: tailscaleHere(), dry, untrusted: names => alertUntrusted(ctx.home, names, send),
    })
  return {
    id: ID,
    description: 'Mail from other computers is now taken only from trusted ones: keep trusting your own computers that were already seen or mailed here',
    dryRun: ctx => go(ctx, true),
    run: ctx => go(ctx, false),
  }
}

/**
 * From this version, a computer takes mail from another only when it trusts it (access/mail-trust).
 * So a fleet keeps working: every one of the owner's own computers (same Tailscale user, untagged) that
 * was already seen here or named in mail here is put on the list of trusted computers, once. With sign-in
 * required the list already decided mail, and nothing is added. Safe to run again: nothing is added twice.
 */
export const mailTrustedComputers: Migration = mailTrustedComputersWith(localTailnet, () => tailscaleCommand() !== null)

const inFlight = new Map<string, Promise<MigrationResult[]>>()

/**
 * Run this one migration if it is not recorded yet. The daemon's start and the mail route's retry share
 * one run per home (and runMigrations' lock keeps `seeyourai migrate` in another process out of the way).
 */
export function runMailTrustMigration(home: string, version: string, migration: Migration = mailTrustedComputers): Promise<MigrationResult[]> {
  const running = inFlight.get(home)
  if (running) return running
  const run = (async () => {
    if ((await readBrain(home)).applied.some(a => a.id === ID)) return []
    return runMigrations([migration], { home, version })
  })().finally(() => inFlight.delete(home))
  inFlight.set(home, run)
  return run
}
