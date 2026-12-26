// Make this computer's Steward once (docs/STEWARD.md): when Claude is signed in and the brain's place is settled (the
// dashboard's start, its sign-in pages, the brain step, or hello in the welcome), at the end of `seeyourai setup`, after an
// agent is made on the dashboard, and after `seeyourai update` on the new code. Running it again does nothing new; a lock file keeps two runs
// from both making one.

import { linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, openSync, rmSync, statSync, writeSync } from 'node:fs'
import { mkdir, writeFile as writeFileAsync } from 'node:fs/promises'
import { dirname } from 'node:path'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { globalConfigPath, loadGlobalConfig } from '../lib/core/global-config.ts'
import { readBotNames, readPastUsernames, usernameError } from '../agents/names.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { renameUsername, retiredIdError, isDisabled } from '../agents/index.ts'
import { displayNameOf } from '../agents/view.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { brainBeingCloned, brainRoot, brainRootChosen } from '../brain/brain-root.ts'
import { MAINTAINER_USERNAME, OLD_USERNAME_RE, STEWARD_GREETING, stewardMadeText } from './view.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { chatOf } from '../chat/index.ts'
import type { MachineCheck } from '../commands/machine-check.ts'
import { maintainerNameFor, maintainerOff, maintainerPurpose, MAINTAINER_ROLE, MAINTAINER_SETTING, MAINTAINER_ALLOW, MAINTAINER_READ_ALLOW, MAINTAINER_FIND_DENY, MAINTAINER_HOST_SWITCH_DENY } from './role.ts'
import { addStewardSpellings, repairMaintainerLaunchFile } from './launch-file.ts'
import { maintainerOf, maintainerRecordPath, readMaintainerRecord, writeMaintainerRecord } from './store.ts'
import { readDefaults } from '../agent-settings/defaults.ts'
import { agentControl, type LifecycleDeps } from '../session/control.ts'
import { createBot, nameError, NewBotError, type CreatedBot, type NewBotDeps, type NewBotRequest } from '../new-agent/index.ts'

export { migrateHostInstructions, repairMaintainerLaunchFile } from './launch-file.ts'

export const MAINTAINER_LOCK = 'maintainer.lock'
/** A lock older than this was left by a run that died: taken over. */
const STALE_LOCK_MS = 10 * 60_000

export type EnsureResult =
  | { made: false; why: 'exists' | 'off' | 'removed' | 'restricted' | 'no-agents' | 'brain' | 'busy'; name?: string }
  | { made: true; name: string; clash: string | null; started: string[]; notStarted?: string }

export interface EnsureDeps {
  seeyouraiHome: string
  harnessDir: string
  /** Where `~` is. */
  home?: string
  /** What makes it; createBot, with the role set here. */
  create?: (r: NewBotRequest, d: NewBotDeps) => Promise<CreatedBot>
  /** The rest of what createBot is given (how `claude` is looked for, sign-in, sessions). Never `role`: that is set here. */
  newBotDeps?: Omit<Partial<NewBotDeps>, 'role' | 'seeyouraiHome' | 'harnessDir'>
  /** Starts it like any agent, with start at login as this computer's default says. Absent: not started. */
  bringUp?: (name: string, service: boolean, o: { notNow?: string }) => Promise<{ did: string[]; notStarted?: string }>
  /** What turning an existing Steward off or on needs (stop, disable, enable, start). Absent: the switch cannot do that. */
  lifecycle?: LifecycleDeps
  say?: (line: string) => void
  now?: () => number
  /** The owner asked for it (the Settings switch): made on a computer of locked-down agents too. */
  byOwner?: boolean
  /** The owner said go (hello in the welcome): a place for the brain not chosen yet becomes the default one. */
  settleBrain?: boolean
}

/** Why nothing was made, in words. */
export function ensureSays(r: EnsureResult): string {
  if (r.made) return `${stewardMadeText(r.name)}${r.clash ? ` (An agent called ${r.clash} already exists, so it is ${r.name}.)` : ''}`
  switch (r.why) {
    case 'exists': return `This computer's Steward is ${r.name}.`
    case 'off': return 'The Steward is off on this computer; turn it on in Settings (Agent settings, Steward)'
    case 'removed': return `The Steward was removed on this computer, so it is not made again. To have it back, turn the Steward on in Settings (Agent settings, Steward)`
    case 'restricted': return 'Every agent on this computer is locked down, so no Steward is made here by itself. To have one, turn the Steward on in Settings (Agent settings, Steward)'
    case 'no-agents': return 'No agents yet, and Claude is not signed in here: the Steward is made once it is.'
    case 'brain': return 'The Steward is made once this computer knows where your brain lives: open the dashboard and say hello to your Steward, or run seeyourai setup.'
    case 'busy': return 'Another run is making the Steward right now, or a brain is being cloned.'
  }
}

/** Is every agent here locked down (a computer set up for a child, or for an app's agents)? */
function onlyLockedDown(home: string, bots: { name: string }[]): boolean {
  return bots.length > 0 && bots.every(b => {
    try {
      const env = parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), b.name), 'utf8'))
      return isRestrictedBot(env, env.BOT_CMD ?? '')
    } catch {
      return false
    }
  })
}

/**
 * Why nothing should be made now, or null when one should. On a computer with no agents the Steward is its first one, and is
 * made only when Claude is signed in there (`signedIn`), and the place of the brain is settled (chosen, or `settleBrain`): before
 * that the setup is still asking for them, and a Steward's folder there would be in the way of a brain cloned into it.
 */
function notNow(home: string, signedIn: boolean, { byOwner = false, settleBrain = false }: Pick<EnsureDeps, 'byOwner' | 'settleBrain'>): EnsureResult | null {
  if (maintainerOff(loadGlobalConfig(home))) return { made: false, why: 'off' }
  const there = maintainerOf(home)
  if (there) return { made: false, why: 'exists', name: there.name }
  const bots = readBotNames(home)
  // The one made here was removed: the owner's choice, kept.
  const rec = readMaintainerRecord(home)
  if (rec && !bots.some(b => b.id === rec.id)) return { made: false, why: 'removed', name: rec.name }
  if (!byOwner && onlyLockedDown(home, bots)) return { made: false, why: 'restricted' }
  if (!bots.length && !signedIn) return { made: false, why: 'no-agents' }
  // Its place is written when the clone is done: until then a Steward would be made in the middle of it, or beside it.
  if (brainBeingCloned(home)) return { made: false, why: 'busy' }
  if (!bots.length && !settleBrain && !brainRootChosen(home)) return { made: false, why: 'brain' }
  return null
}

/** Takes the lock, or null when another run holds it. */
function lock(home: string, now: number): (() => void) | null {
  const file = join(home, MAINTAINER_LOCK)
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      writeSync(fd, `${process.pid}\n`)
      closeSync(fd)
      return () => rmSync(file, { force: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const at = statSync(file, { throwIfNoEntry: false })?.mtimeMs
      if (at === undefined || now - at < STALE_LOCK_MS) return null
      rmSync(file, { force: true })
    }
  }
  return null
}

/** What Settings shows for the Steward's switch: `on` (it runs, or is made after the first agent), `off` (the setting says so, or the Steward itself was disabled from its own page), `removed` (made here once, then removed: not made again until it is turned on). */
export type HostSwitch = 'on' | 'off' | 'removed'

/** Is the Steward that is here disabled (AGENT_DISABLED in its declaration)? */
function hostDisabled(home: string, name: string): boolean {
  try { return isDisabled(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), name), 'utf8'))) } catch { return false }
}

export function hostSwitchState(home: string): HostSwitch {
  if (maintainerOff(loadGlobalConfig(home))) return 'off'
  const there = maintainerOf(home)
  if (there && hostDisabled(home, there.name)) return 'off'
  const rec = readMaintainerRecord(home)
  if (rec && !there && !readBotNames(home).some(b => b.id === rec.id)) return 'removed'
  return 'on'
}

export async function setConfigLine(home: string, key: string, value: string | null): Promise<void> {
  const p = globalConfigPath(home)
  const text = existsSync(p) ? readFileSync(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFileAsync(p, setLiveEnvLine(text, key, value), { mode: 0o600 })
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * The Steward's switch (`seeyourai internal steward on|off`, and Settings). Off: none is made here from now on, and
 * the one that is there is turned off like any agent (`disableBot`: its session ends, nothing starts it, its
 * memory, folder and settings stay). On: the setting is cleared, a disabled Steward is enabled and started, a
 * removed one is forgotten and made again when there is an agent. When a step fails it throws with the reason
 * and the setting is put back, so the setting and the agent never disagree. Doing it twice is harmless.
 * The caller checks who is asking.
 */
export async function setHostSwitch(on: boolean, d: EnsureDeps): Promise<{ lines: string[]; result?: EnsureResult; notStarted?: string }> {
  const home = d.seeyouraiHome
  const before = maintainerOff(loadGlobalConfig(home)) ? 'off' : null
  const there = maintainerOf(home)
  if (!on) {
    // The setting first, so nothing makes another while this one is being stopped; put back when it cannot be stopped.
    await setConfigLine(home, MAINTAINER_SETTING, 'off')
    if (!there) return { lines: ['Off: no Steward will be made on this computer.'] }
    if (!d.lifecycle) { await setConfigLine(home, MAINTAINER_SETTING, before); throw new Error('this computer cannot turn the Steward off from here') }
    try {
      const r = await agentControl(d.lifecycle).disable(there.name)
      return { lines: [`Off: no Steward will be made on this computer, and ${there.name} is turned off. Its memory, folder and settings stay.`, ...r.did] }
    } catch (e) {
      await setConfigLine(home, MAINTAINER_SETTING, before)
      throw new Error(`The Steward was not turned off: ${why(e)}`)
    }
  }
  await setConfigLine(home, MAINTAINER_SETTING, null)
  const lines: string[] = []
  if (there && hostDisabled(home, there.name)) {
    if (!d.lifecycle) { await setConfigLine(home, MAINTAINER_SETTING, before); throw new Error('this computer cannot turn the Steward on from here') }
    try {
      lines.push(...(await agentControl(d.lifecycle).enable(there.name)).did)
    } catch (e) {
      await setConfigLine(home, MAINTAINER_SETTING, before)
      throw new Error(`The Steward was not turned on: ${why(e)}`)
    }
    // Enabled and on: the setting and the agent agree even when it does not start; say so.
    try { lines.push(...(await agentControl(d.lifecycle).start(there.name)).did) } catch (e) {
      const notStarted = `${there.name} is on but did not start: ${why(e)}`
      return { lines: [...lines, notStarted], notStarted }
    }
    return { lines }
  }
  // A removed one is forgotten, so it is made again.
  const rec = readMaintainerRecord(home)
  const removed = !!rec && !readBotNames(home).some(b => b.id === rec.id)
  if (removed) rmSync(maintainerRecordPath(home), { force: true })
  // One was here, so its place was settled: not asked again when it was the only agent.
  const result = await ensureMaintainer({ ...d, byOwner: true, settleBrain: removed })
  return { lines: [ensureSays(result), ...(result.made ? result.started : [])], result }
}

/** Its first message, a fixed text, so nothing is spent before the owner writes. Only into an empty chat. */
async function greet(home: string, name: string, at: number): Promise<void> {
  const chat = chatOf(home, name)
  if ((await chat.read('voice', 1)).length) return
  await chat.sayOnce('voice', randomBytes(4).toString('hex'), STEWARD_GREETING, new Date(at).toISOString())
}

/** Is this process a job's or a clone's? Neither ever makes a Steward. */
export const inJobOrCopy = (env: Readonly<Record<string, string | undefined>>): boolean => !!(env.SEEYOURAI_JOB || env.SEEYOURAI_INSTANCE)

/**
 * The dashboard's automatic way in: makes the Steward as soon as Claude is signed in here, with no other agent needed. Call it
 * at the dashboard's start, whenever a page sees a sign-in, and when the brain's place is chosen; calls that overlap are one.
 * Never in a job, a clone or a test home. One it makes is one line in the dashboard's log. Never rejects.
 */
export function stewardOnSignIn(
  d: EnsureDeps & { signedIn: () => Promise<MachineCheck | null>; env?: Readonly<Record<string, string | undefined>> },
): () => Promise<EnsureResult | null> {
  let running: Promise<EnsureResult | null> | undefined
  const once = async (): Promise<EnsureResult | null> => {
    const env = d.env ?? process.env
    if (env.SEEYOURAI_TEST_SANDBOX === '1' || inJobOrCopy(env)) return null
    // The files first: asking whether Claude is signed in starts a program.
    const skip = notNow(d.seeyouraiHome, true, d)
    if (skip) return skip
    if ((await d.signedIn())?.state !== 'ok') return null
    return await ensureMaintainer({ say: line => void process.stdout.write(`steward: ${line}\n`), ...d, newBotDeps: { ...d.newBotDeps, signedIn: d.signedIn } })
  }
  return () => running ??= once()
    .catch(e => { process.stderr.write(`steward: not made: ${why(e)}\n`); return null })
    .finally(() => { running = undefined })
}

/** Makes the Steward when this install should have one and has none. */
export async function ensureMaintainer(d: EnsureDeps): Promise<EnsureResult> {
  const home = d.seeyouraiHome
  // Asked only when it decides something: the check starts `claude`.
  const signedIn = readBotNames(home).length === 0 && (await d.newBotDeps?.signedIn?.().catch(() => null))?.state === 'ok'
  const skip = notNow(home, signedIn, d)
  if (skip) return skip
  const unlock = lock(home, (d.now ?? Date.now)())
  if (!unlock) return { made: false, why: 'busy' }
  try {
    // Again, inside the lock: another run may have just made it.
    const again = notNow(home, signedIn, d)
    if (again) return again
    const bots = readBotNames(home)
    // As the setup's brain step does for the default folder, so it is not asked again.
    if (!bots.length && !brainRootChosen(home)) {
      const brain = brainRoot(home)
      await mkdir(brain, { recursive: true })
      await setConfigLine(home, 'BRAIN_ROOT', brain)
    }
    const tried = new Set<string>()
    const taken = (n: string) => tried.has(n.toLowerCase()) || nameError(n, true) !== null || retiredIdError(home, n) !== null
      || bots.some(b => b.name.toLowerCase() === n.toLowerCase() || b.username.toLowerCase() === n.toLowerCase())
    const startAtLogin = readDefaults(home).startAtLogin ?? false
    for (;;) {
      const { name, clash } = maintainerNameFor(taken)
      let made: CreatedBot
      try {
        made = await (d.create ?? createBot)(
          { name, where: 'new', purpose: maintainerPurpose(), provider: 'claude', consent: true, service: startAtLogin },
          { shortcut: null, ...d.newBotDeps, seeyouraiHome: home, harnessDir: d.harnessDir, home: d.home ?? d.newBotDeps?.home ?? homedir(), role: MAINTAINER_ROLE },
        )
      } catch (e) {
        // Taken in a way only the full check sees (a terminal session of that name): the next name.
        if (e instanceof NewBotError && e.field === 'name' && tried.size < 5) {
          tried.add(name.toLowerCase())
          continue
        }
        throw e
      }
      const id = readBotNames(home).find(b => b.name === made.name)?.id ?? ''
      await writeMaintainerRecord(home, { id, name: made.name, made: new Date((d.now ?? Date.now)()).toISOString() })
      // There before anyone opens its chat. A failure here leaves the Steward made.
      await greet(home, made.name, (d.now ?? Date.now)()).catch(e => d.say?.(`The Steward's first message was not written: ${why(e)}`))
      const up = d.bringUp ? await d.bringUp(made.name, startAtLogin, made.notSignedIn ? { notNow: 'Claude is not signed in on this machine, so it was not started.' } : {}) : { did: [] }
      const result: EnsureResult = { made: true, name: made.name, clash: clash && name !== clash ? clash : null, started: up.did, ...(up.notStarted ? { notStarted: up.notStarted } : {}) }
      d.say?.(ensureSays(result))
      return result
    }
  } finally {
    unlock()
  }
}

export interface UsernameMigrationDeps {
  seeyouraiHome: string
  /** Is this agent on a turn right now? Absent: never busy. */
  isBusy?: (name: string) => Promise<boolean>
  now?: () => number
}

/**
 * `migrate` gives an install's Steward the username `steward`, once, while it still has a name it was given
 * automatically: the one it was made with, or `host`/`maintainer` (with or without `-2`…) as earlier versions named
 * it. A display name or a username the owner chose is theirs, and is never changed. Only the username changes (the
 * same step as `agent rename-id`): its ID, folder, memory, chat, board, schedules, mail box, picture and login entry
 * stay, nothing restarts, and the old name keeps reaching it. Skipped, with one line, when it is busy or the rename is
 * refused; tried again next time. Never throws. Returns what to tell the owner, or null.
 */
export async function migrateMaintainerUsername(d: UsernameMigrationDeps): Promise<string | null> {
  try {
    const home = d.seeyouraiHome
    const rec = readMaintainerRecord(home)
    if (!rec || rec.stewarded) return null
    const bot = readBotNames(home).find(b => b.id === rec.id)
    // Gone, or not the one made here: not ours to touch.
    if (!bot || !bot.maintainer || bot.name !== rec.name) return null
    const record = () => writeMaintainerRecord(home, { ...rec, stewarded: new Date((d.now ?? Date.now)()).toISOString() })
    const now = bot.username.toLowerCase()
    const own = bot.name.toLowerCase()
    const automatic = (n: string) => n === own || OLD_USERNAME_RE.test(n)
    // The owner's: a username they typed (now or before), going back to the made name after `maintainer`, or a name to show.
    const chosen = (now === own ? !!rec.usernamed && !OLD_USERNAME_RE.test(now) : !/^maintainer(?:-\d+)?$/.test(now))
      || Object.entries(readPastUsernames(home)).some(([old, p]) => p.id === rec.id && !automatic(old))
      || !!displayNameOf(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), bot.name), 'utf8')))
    if (chosen || /^steward(?:-\d+)?$/.test(now)) { await record(); return null }
    if (await d.isBusy?.(bot.name)) return `The Steward is on a turn, so its username was not changed to ${MAINTAINER_USERNAME} this time; the next \`seeyourai migrate\` tries again.`
    let to = MAINTAINER_USERNAME
    for (let i = 2; usernameError(home, bot, to) !== null; i++) {
      if (i > 20) return `The Steward's username was not changed to ${MAINTAINER_USERNAME} (no free name); the next \`seeyourai migrate\` tries again.`
      to = `${MAINTAINER_USERNAME}-${i}`
    }
    try {
      await renameUsername(home, bot.name, to)
    } catch (e) {
      return `The Steward's username was not changed to ${to} (${e instanceof Error ? e.message : String(e)}); the next \`seeyourai migrate\` tries again.`
    }
    await record()
    return `The Steward's username is now ${to}${to === MAINTAINER_USERNAME ? '' : ` (an agent already has ${MAINTAINER_USERNAME})`}. ${bot.username} still reaches it.`
  } catch (e) {
    return `The Steward's username was not changed (${e instanceof Error ? e.message : String(e)}); the next \`seeyourai migrate\` tries again.`
  }
}

/** Allow entries added after Maintainers were first made: the only ones a refresh adds back. */
export const MAINTAINER_ALLOW_ADDED: readonly string[] = ['mcp__web', ...MAINTAINER_READ_ALLOW, 'Bash(seeyourai agent sync:*)', 'Bash(seeyourai internal steward status)', 'Bash(seeyourai internal steward settings)', 'Bash(seeyourai internal steward settings:*)', 'Bash(seeyourai internal steward propose:*)', 'Bash(seeyourai internal steward do:*)', 'Bash(seeyourai internal steward history)', 'Bash(seeyourai internal steward history:*)', 'Bash(seeyourai internal steward brain:*)', 'Bash(seeyourai learn history:*)', 'Bash(seeyourai learn:*)', 'Bash(seeyourai internal exposure)', 'Bash(seeyourai internal exposure:*)']

/** Deny entries added after Maintainers were first made. A deny the owner took out of the original list stays out. */
export const MAINTAINER_DENY_ADDED: readonly string[] = [...MAINTAINER_FIND_DENY, ...MAINTAINER_HOST_SWITCH_DENY]

const gained = (kind: 'allowed' | 'denied', items: readonly string[]): string =>
  `${items.length} ${kind} ${items.length === 1 ? 'entry' : 'entries'} (${items.join(', ')})`

/**
 * Adds the MAINTAINER_ALLOW_ADDED entries an existing Steward's `.claude/settings.json` lacks (made before
 * they existed), and the newer find deny rules. Only those: an entry the owner took out of the original list
 * stays out. Owner additions stay. Run by `migrate`. Never throws; returns what to tell the owner, or null
 * when nothing changed.
 */
export function refreshMaintainerSettings(home: string): string | null {
  try {
    const bot = maintainerOf(home)
    if (!bot) return null
    const dir = parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), bot.name), 'utf8')).BOT_DIR
    if (!dir) return null
    const file = join(dir, '.claude', 'settings.json')
    const linked = linkedPart(dir, '.claude/settings.json')
    if (linked) return `${linkedSays(linked)}. The Steward's permissions were not updated.`
    const json = JSON.parse(readFileSync(file, 'utf8')) as { permissions?: { allow?: unknown; deny?: unknown } }
    if (!json || typeof json !== 'object' || !json.permissions || typeof json.permissions !== 'object') return null
    const allow = json.permissions.allow === undefined ? [] : json.permissions.allow
    if (!Array.isArray(allow)) return null
    const missing = MAINTAINER_ALLOW_ADDED.filter(a => MAINTAINER_ALLOW.includes(a) && !allow.includes(a))
    const deny = json.permissions.deny
    const denyAdded = Array.isArray(deny) ? MAINTAINER_DENY_ADDED.filter(d => !deny.includes(d)) : []
    if (missing.length) json.permissions.allow = [...allow, ...missing]
    if (denyAdded.length && Array.isArray(deny)) json.permissions.deny = [...deny, ...denyAdded]
    if (missing.length || denyAdded.length) writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
    // Entries the owner added under an older spelling of the command count for the new one too.
    const spelled = addStewardSpellings(dir)
    missing.push(...spelled.allow)
    denyAdded.push(...spelled.deny)
    if (!missing.length && !denyAdded.length) return null
    const parts = [...(missing.length ? [gained('allowed', missing)] : []), ...(denyAdded.length ? [gained('denied', denyAdded)] : [])]
    return `The Steward's permissions gained ${parts.join(' and ')}.`
  } catch {
    return null
  }
}

/** The same for this install's Steward. Run by `migrate`, and by its watchdog before each launch. */
export function repairMaintainerLaunch(home: string): string | null {
  try {
    const bot = maintainerOf(home)
    if (!bot) return null
    return repairMaintainerLaunchFile(botEnvPath(botsDirOf(home), bot.name))
  } catch {
    return null
  }
}

