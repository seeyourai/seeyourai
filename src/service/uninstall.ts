// `seeyourai uninstall`: the inverse of install.sh and `seeyourai install-cron`. First a plan, the
// exact list of what goes; nothing is touched until it is applied. In this order, so nothing that
// is still installed starts again what was just stopped:
//
//   1. the tick (its LaunchAgent, or its block in the crontab: only those lines)
//   2. every bot, one at a time, as `bot stop` stops it, and its own service put away; one whose
//      session or services could not be looked at is stopped too, to be safe
//   3. the dashboard: its service (launchd or systemd --user) and a background one
//   4. the `<bot>` shortcuts, the `seeyourai` command, the PATH line install added to a shell's
//      startup file, and <home>/runtime (the files the binary writes out)
//   5. with --purge, the rest of <home>: config, declarations, channel state, secrets
//
// Bot folders are never removed, with --purge too: they hold the bots' memory and may be the
// user's git repos. --purge never enters <home>/checkouts, provisioned or providers (PURGE_KEEPS),
// whose bots may no longer be declared (`bot remove` and `provision remove` keep their folders),
// and a declared bot's folder anywhere else in <home> stays with what leads to it.
//
// If a step fails, the steps that would take away seeyourai itself (the command, its shortcuts,
// the PATH line, the runtime, the home) are skipped, so `seeyourai uninstall` can run again.
//
// Only paths found here are removed (INSTALLED says where install.sh puts each), checked again at
// the moment of removal, and a link is removed as the link: nothing is followed out of them.

import { lstatSync, readdirSync, readlinkSync, statSync, type Stats } from 'node:fs'
import { readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { sessionOf, isShortcut, notedShortcut } from '../agents/index.ts'
import { readDeclared, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { xmlUnescape } from '../lib/core/xml.ts'
import { DAEMON_LABEL, DAEMON_UNIT, type DaemonUnit } from './daemon-unit.ts'
import { oomDropIn, removeOomDropIn } from './oom-policy.ts'
import { expand, real, serviceSays } from './service-file.ts'
import { assertUnitKeepsTmux, serviceLoaded } from './service-manager.ts'
import type { ExecResult } from '../lib/core/proc.ts'
import { backgroundPids, stopBackground, type BackgroundDeps } from './daemon-background.ts'
import { cronTickBlock, TICK_LABEL, tickAgentPath, withoutCronBlock } from './register-cron.ts'

/** What one step removes. */
export type Kind = 'tick' | 'bot' | 'dashboard-service' | 'background-dashboard' | 'shortcut' | 'binary' | 'alias' | 'path-line' | 'runtime' | 'purge' | 'home'

/** The steps that take away what running uninstall again needs: skipped once a step has failed. */
const RETRY_NEEDS: ReadonlySet<Kind> = new Set(['shortcut', 'binary', 'alias', 'path-line', 'runtime', 'purge', 'home'])

/**
 * The folders of <home> that --purge never enters or removes, whole: what is in them is a bot's,
 * and its bot may no longer be declared, so it cannot be told from the declarations.
 */
export const PURGE_KEEPS: readonly { entry: string; what: string }[] = [
  { entry: 'checkouts', what: "agents' folders, with their memory, also of agents no longer declared (seeyourai agent remove keeps the folder)" },
  { entry: 'provisioned', what: "provisioned agents' folders, and provisioned/.removed, where seeyourai provision remove puts a removed one" },
  { entry: 'providers', what: "the Claude Code config of agents on another model provider: their sessions, as ~/.claude holds the other agents'" },
]

/** The comment install.sh writes above the PATH line it adds to a shell's startup file. */
// Data, not wording: every existing install wrote exactly this, so uninstall must keep matching it.
export const PATH_MARKER = '# added by seeyourai install — CLI + per-bot join aliases'

/** The exact text install.sh appends to a shell's startup file for `bindir`. */
export const pathLines = (bindir: string): string => `\n${PATH_MARKER}\nexport PATH="${bindir}:$PATH"\n`

/** The startup files install.sh may have added that line to, in ~. */
export const RC_FILES = ['.zshrc', '.bash_profile', '.bashrc', '.profile'] as const

/**
 * Everything install.sh puts down, each with the text in install.sh that does it, and the step
 * of the plan that takes it away. tests/uninstall.test.ts holds this to install.sh: a new thing
 * the installer writes fails that test until it is here, and so until uninstall removes it.
 */
export const INSTALLED: readonly { what: string; installSh: string; removedBy: Kind }[] = [
  { what: 'the release binary', installSh: 'mv -f "$DOWNLOADED" "$BINDIR/seeyourai"', removedBy: 'binary' },
  { what: 'a link to a binary built in a checkout', installSh: 'ln -sf "$OUT" "$BINDIR/seeyourai"', removedBy: 'binary' },
  { what: "a link to a checkout's launcher", installSh: 'ln -sf "$ROOT/bin/seeyourai" "$BINDIR/seeyourai"', removedBy: 'binary' },
  { what: "the brand pack's command alias: a link next to seeyourai, to it", installSh: 'ln -sfn seeyourai "$BINDIR/$ALIAS"', removedBy: 'alias' },
  { what: 'the PATH line in a shell startup file', installSh: PATH_MARKER, removedBy: 'path-line' },
  { what: 'the dashboard LaunchAgent', installSh: '"$dir/ai.seeyour.daemon.plist" plist', removedBy: 'dashboard-service' },
  { what: 'the dashboard systemd --user unit', installSh: '"$dir/seeyourai-daemon.service" unit', removedBy: 'dashboard-service' },
  { what: 'the dashboard as a background process', installSh: '"$BINDIR/seeyourai" daemon start', removedBy: 'background-dashboard' },
  { what: 'the tick (install-cron: a LaunchAgent, or a crontab block)', installSh: '"$BINDIR/seeyourai" install-cron', removedBy: 'tick' },
]

export type Exec = (cmd: string[], o?: { stdin?: string }) => Promise<ExecResult>

/** The file system, as uninstall uses it. Nothing here follows a link. */
export interface UninstallFs {
  lstat(p: string): Stats | null
  readdir(p: string): string[]
  /** Where a link points (as written), or null when it is not a link. */
  readlink(p: string): string | null
  readFile(p: string): Promise<string | null>
  /** Its text replaced, in one rename, with its mode kept. */
  replaceFile(p: string, text: string): Promise<void>
  unlink(p: string): Promise<void>
  /** An empty folder. */
  rmdir(p: string): Promise<void>
  /** A folder and everything in it; links in it are removed, never followed. */
  rmTree(p: string): Promise<void>
}

export const realFs: UninstallFs = {
  lstat: p => lstatSync(p, { throwIfNoEntry: false }) ?? null,
  readdir: p => readdirSync(p).sort(),
  readlink: p => {
    try {
      return readlinkSync(p)
    } catch {
      return null
    }
  },
  readFile: p => readFile(p, 'utf8').catch(() => null),
  replaceFile: async (p, text) => {
    const tmp = `${p}.seeyourai-uninstall.${process.pid}`
    await writeFile(tmp, text, { mode: statSync(p).mode & 0o7777, flag: 'wx' })
    await rename(tmp, p)
  },
  unlink: p => unlink(p),
  rmdir: p => rmdir(p),
  rmTree: p => rm(p, { recursive: true }),
}

/** A declared bot, as the plan needs it. */
export interface BotHere {
  name: string
  dir: string
  session: string
  running: boolean
  /** Its own service files (launchd or systemd), which would start it again. */
  services: string[]
  /** What could not be told about it (whether it runs, its services), and why: it is stopped anyway, to be safe. */
  unsure?: string[]
}

export interface UninstallDeps {
  platform: NodeJS.Platform
  /** Where `~` is. */
  home: string
  seeyouraiHome: string
  env: Record<string, string | undefined>
  uid: number
  /** launchctl, systemctl, crontab. crontab -l's output must come back as it is, untrimmed. */
  exec: Exec
  fs: UninstallFs
  bots: {
    declared: () => Promise<BotHere[]>
    /** Stops it as `bot stop` does and puts its services away; what was done. */
    stop: (name: string) => Promise<string[]>
  }
  /** The dashboard's service file, and whose it is (daemon-unit.ts). */
  unit: () => DaemonUnit
  /** Can systemd --user be asked (userServicesUp)? */
  servicesUp: () => Promise<boolean>
  background: BackgroundDeps
  /** This process, when it is a compiled binary: its path. */
  binary: string | null
  /** Between two looks at something that is going away. */
  pause: () => Promise<void>
}

export interface Item {
  kind: Kind
  /** What goes, exactly, in one line. */
  label: string
  /** Does it; throws when it could not. What it did, when there is more to say. */
  run: () => Promise<string[] | void>
}

export interface Plan {
  remove: Item[]
  /** What stays, and how to remove it. */
  keep: string[]
  /** What was left alone, and why. */
  notes: string[]
  /** What could not even be looked at: the uninstall cannot say it is complete. */
  problems: string[]
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Under a seeyourai checkout: its launcher or a binary built there. Never removed. */
const inCheckout = (p: string, fs: UninstallFs) => fs.lstat(join(dirname(dirname(p)), 'src', 'cli.ts')) !== null

/** The `seeyourai` a dashboard service file runs, read as install.sh's service_launcher reads it. */
export function serviceLauncher(text: string, kind: 'plist' | 'unit', home: string): string | null {
  const m = kind === 'plist' ? /exec "([^"]*\/seeyourai)" internal daemon/.exec(text) : /^ExecStart="?([^"\n]*\/seeyourai)"? internal daemon/m.exec(text)
  if (!m) return null
  const p = m[1]!.replace(/^(\$HOME|%h)(?=\/)/, () => home)
  return kind === 'plist' ? xmlUnescape(p) : p.replaceAll('%%', '%')
}

/** What would be removed and what stays. Reads only: nothing is changed. */
export async function planUninstall(o: { purge: boolean }, d: UninstallDeps): Promise<Plan> {
  const plan: Plan = { remove: [], keep: [], notes: [], problems: [] }
  const allowed = new Set<string>()
  const add = (kind: Kind, label: string, run: Item['run']) => plan.remove.push({ kind, label, run })
  /** Removes a path the plan found, as what it is: a link or a file is unlinked, a folder taken whole. */
  const removal: Removal = (kind, path, label, around = {}) => {
    allowed.add(path)
    add(kind, label, async () => {
      await around.before?.()
      const st = d.fs.lstat(path)
      if (st?.isDirectory()) await d.fs.rmTree(path)
      else if (st) await d.fs.unlink(path)
      await around.after?.()
    })
  }
  const exists = (p: string) => d.fs.lstat(p) !== null
  const home = d.seeyouraiHome
  const mine = real(home)
  const theirsIf = (said: string | null | undefined) => (said === undefined ? null : real(said === null ? join(d.home, '.seeyourai') : expand(said, d.home)))

  // --- 1. the tick
  /** The command the tick runs: install-cron wrote it, so it is one install put down. */
  const tickBins: string[] = []
  if (d.platform === 'darwin') {
    const agent = tickAgentPath(d.env, d.home)
    if (exists(agent)) {
      const theirs = theirsIf(serviceSays(agent, 'SEEYOURAI_HOME', d.home))
      if (theirs !== null && theirs !== mine) plan.notes.push(`${agent} is the tick of ${theirs}, not of ${home}, so it stays.`)
      else {
        removal('tick', agent, `the tick: ${agent} (launchd ${TICK_LABEL})`, { before: () => unloadLaunchd(TICK_LABEL, d) })
        tickBins.push(xmlUnescape(/<key>\s*ProgramArguments\s*<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec((await d.fs.readFile(agent)) ?? '')?.[1] ?? ''))
      }
    }
  }
  const tab = await d.exec(['crontab', '-l'])
  const said = tab.stderr.trim()
  if (tab.code !== 0 && said && !/no crontab/i.test(said)) {
    plan.problems.push(`Your crontab could not be read (${said}), so a tick line in it, if there is one, was not looked for. Check with: crontab -l`)
  } else {
    const block = cronTickBlock(tab.code === 0 ? tab.stdout : '')
    if (block === 'unterminated') plan.problems.push('Your crontab has the SEEYOURAI TICK start marker without its end marker, so it was left alone. Remove that block yourself: crontab -e')
    else if (block !== null) {
      const theirs = real(block.seeyouraiHome === null ? join(d.home, '.seeyourai') : expand(block.seeyouraiHome, d.home))
      if (theirs !== mine) plan.notes.push(`The tick in your crontab is ${theirs}'s, not ${home}'s, so it stays.`)
      else {
        add('tick', `the tick: its ${block.lines.length} lines in your crontab, from SEEYOURAI TICK to its end marker (every other line stays as it is)`, () => removeCronTick(d))
        tickBins.push(...block.lines.flatMap(l => /^\* \* \* \* \* (.+) tick$/.exec(l)?.[1] ?? []))
      }
    }
  }

  // --- 2. the bots
  const bots = await d.bots.declared()
  for (const b of bots) {
    // One that could not be looked at may be running: it is stopped as a running one is, and if
    // that fails, the command stays (RETRY_NEEDS) rather than be removed from under it.
    const unsure = b.unsure ?? []
    if (!b.running && !b.services.length && !unsure.length) continue
    const parts = [
      ...(b.running ? [`stop it (its session '${b.session}')`] : unsure.length ? [`stop it (its session '${b.session}', if it runs)`] : []),
      ...(b.services.length ? [`put away its service ${b.services.join(', ')}`] : unsure.length ? ['put away any service it has'] : []),
    ]
    add('bot', `agent ${b.name}: ${parts.join(', and ')}${unsure.length ? `, to be safe: ${unsure.join('; ')}` : ''}`, () => d.bots.stop(b.name))
  }

  // --- 3. the dashboard
  const unit = d.unit()
  if (unit.file !== null && exists(unit.file)) {
    if (unit.whose !== 'ours') plan.notes.push(unit.why)
    else if (d.platform === 'darwin') removal('dashboard-service', unit.file, `the dashboard service: ${unit.file} (launchd ${DAEMON_LABEL})`, { before: () => unloadLaunchd(DAEMON_LABEL, d) })
    else {
      const file = unit.file
      const extra = exists(oomDropIn(file)) ? `, and ${oomDropIn(file)} if it is as seeyourai wrote it` : ''
      removal('dashboard-service', file, `the dashboard service: ${file} (systemd --user ${DAEMON_UNIT})${extra}`, {
        before: () => disableUnit(file, d),
        after: async () => {
          await removeOomDropIn(file, d.fs)
          if (await d.servicesUp()) await d.exec(['systemctl', '--user', 'daemon-reload'])
        },
      })
    }
  }
  const pids = await backgroundPids(home, d.background).catch(() => [])
  if (pids.length) add('background-dashboard', `the dashboard running in the background (pid ${pids.join(', ')})`, async () => void (await stopBackground(home, d.background)))

  // --- 4. the command, its shortcuts, the PATH line, the runtime
  const launcher = unit.whose === 'ours' && unit.file !== null && exists(unit.file)
    ? serviceLauncher((await d.fs.readFile(unit.file)) ?? '', d.platform === 'darwin' ? 'plist' : 'unit', d.home)
    : null
  // Where install.sh put the command: the usual place, SEEYOURAI_BINDIR, and the command the
  // dashboard service and the tick run (--bindir). Not just wherever this one runs from.
  const commands = unique([join(home, 'bin', 'seeyourai'), d.env.SEEYOURAI_BINDIR && join(expandTilde(d.env.SEEYOURAI_BINDIR, d.home), 'seeyourai'), launcher, ...tickBins]
    .filter((p): p is string => !!p && p.startsWith('/') && basename(p) === 'seeyourai'))
  const bindirs = unique(commands.map(p => dirname(p)))
  if (d.binary && !commands.includes(d.binary)) plan.notes.push(`This seeyourai runs from ${d.binary}, which is not where install put it, so it stays. Delete it yourself when you no longer want it.`)

  const noted = await notedShortcuts(home, d.fs)
  const names = [...bots.map(b => b.name), ...noted.map(n => basename(n.at))]
  const shortcuts = unique([...bindirs.flatMap(dir => names.map(n => join(dir, n))), ...noted.map(n => n.at)])
  for (const p of shortcuts) {
    if (!exists(p) || !(await isShortcut(p))) continue
    // Its note goes with it: it would name a shortcut that is no longer there.
    const note = noted.find(n => n.at === p)?.note
    removal('shortcut', p, `${p} (the '${basename(p)}' command)`, { after: async () => void (note && d.fs.lstat(note) && (await d.fs.unlink(note))) })
  }

  for (const p of commands) {
    const st = d.fs.lstat(p)
    if (st === null) continue
    if (inCheckout(p, d.fs)) plan.notes.push(`${p} is in a seeyourai checkout, so it stays. Delete the checkout yourself when you no longer want it.`)
    else if (st.isSymbolicLink()) removal('binary', p, `${p} (the seeyourai command: a link; what it points to stays)`)
    else if (st.isFile()) removal('binary', p, `${p} (the seeyourai command)`)
    else plan.notes.push(`${p} is not a file, so it stays.`)
  }

  // The alias install.sh links next to the command for a brand pack's `command`: a link whose
  // target is exactly `seeyourai`, in a folder install put the command in. Anything else stays.
  for (const dir of bindirs) {
    for (const e of entries(dir, d.fs)) {
      const p = join(dir, e)
      if (e === 'seeyourai' || !d.fs.lstat(p)?.isSymbolicLink() || d.fs.readlink(p) !== 'seeyourai') continue
      removal('alias', p, `${p} (the '${e}' command: a link to seeyourai, the brand's alias)`)
    }
  }

  for (const f of RC_FILES) {
    const rc = join(d.home, f)
    const st = d.fs.lstat(rc)
    if (st === null) continue
    const text = (await d.fs.readFile(rc)) ?? ''
    const dirs = bindirs.filter(b => text.includes(pathLines(b)))
    if (!dirs.length) {
      if (text.includes(PATH_MARKER)) plan.notes.push(`${rc} has a line marked "added by seeyourai install" that is not as install wrote it, so it stays. Delete it, and the export PATH line under it, yourself.`)
      continue
    }
    if (st.isSymbolicLink()) {
      plan.notes.push(`${rc} is a link, so it is not changed. Delete the line marked "added by seeyourai install" and the export PATH line under it yourself.`)
      continue
    }
    for (const b of dirs) add('path-line', `the PATH line for ${b} in ${rc} (the 2 lines install added; the rest stays)`, () => removePathLines(rc, b, d.fs))
  }

  const runtime = join(home, 'runtime')
  const rt = d.fs.lstat(runtime)
  if (rt !== null) removal('runtime', runtime, rt.isSymbolicLink() ? `${runtime} (a link; what it points to stays)` : `${runtime} (the files the binary writes out: skills, service templates, the speech worker)`)

  // --- 5. the home: config and secrets, with --purge
  const botDirs = bots.map(b => real(b.dir))
  const binDir = join(home, 'bin')
  if (o.purge) purge(plan, d, removal, allowed, botDirs)
  else if (exists(home)) {
    // Only what this removes was in it: the folder goes too.
    const left = entries(home, d.fs).filter(e => !(e === 'runtime' && allowed.has(runtime)) && !(e === 'bin' && onlyRemoved(binDir, allowed, d.fs)))
    if (!left.length) emptyFolders(plan, d, [binDir, home])
    else {
      if (onlyRemoved(binDir, allowed, d.fs)) emptyFolders(plan, d, [binDir])
      plan.keep.push(`${home}: your settings, agent declarations, channel state, chat history and secrets. To remove it too, run seeyourai uninstall --purge instead (once this has run, the seeyourai command is gone), or delete the folder yourself. --purge keeps the agents' folders in it: ${PURGE_KEEPS.map(k => `${k.entry}/`).join(', ')}.`)
    }
  }
  const folders = bots.filter(b => exists(b.dir))
  if (folders.length) {
    plan.keep.push(`Your agents' folders, with their memory. seeyourai never removes these, not with --purge either: they may be your git repos. Delete one yourself when you no longer want it:`)
    for (const b of folders) plan.keep.push(`  ${b.dir}  (${b.name})`)
  }
  return plan
}

type Removal = (kind: Kind, path: string, label: string, around?: { before?: () => Promise<void>; after?: () => Promise<void> }) => void

const unique = <T>(xs: T[]): T[] => xs.filter((x, i) => xs.indexOf(x) === i)

const entries = (dir: string, fs: UninstallFs): string[] => {
  try {
    return fs.readdir(dir)
  } catch {
    return []
  }
}

/** A folder whose every entry this removes. */
function onlyRemoved(dir: string, allowed: Set<string>, fs: UninstallFs): boolean {
  const st = fs.lstat(dir)
  return st !== null && st.isDirectory() && entries(dir, fs).every(e => allowed.has(join(dir, e)))
}

/** These folders, once empty, deepest first; one that is not empty then stays. */
function emptyFolders(plan: Plan, d: UninstallDeps, dirs: string[]): void {
  for (const dir of dirs) {
    const st = d.fs.lstat(dir)
    if (st === null || !st.isDirectory()) continue
    plan.remove.push({
      kind: 'home',
      label: `${dir} (empty by then)`,
      run: async () => {
        if (d.fs.lstat(dir) === null) return
        const left = entries(dir, d.fs)
        if (left.length) return [`not empty (${left.join(', ')}), so it stays`]
        await d.fs.rmdir(dir)
      },
    })
  }
}

/** --purge: every entry of the home but a bot's folder and the folders leading to it. */
function purge(plan: Plan, d: UninstallDeps, removal: Removal, allowed: Set<string>, botDirs: string[]): void {
  const home = d.seeyouraiHome
  const st = d.fs.lstat(home)
  if (st === null) return
  if (st.isSymbolicLink()) {
    plan.problems.push(`${home} is a link, so --purge removed nothing through it. Delete what it points to yourself.`)
    return
  }
  const at = real(home)
  const user = real(d.home)
  if (at === '/' || at === user || (user + '/').startsWith(at + '/')) {
    plan.problems.push(`${home} is your home folder or holds it, so --purge removed nothing from it.`)
    return
  }
  if (botDirs.some(b => at === b || at.startsWith(b + '/'))) {
    plan.problems.push(`${home} is inside an agent's folder, so --purge removed nothing from it.`)
    return
  }
  const first = purgeWalk(home, at, botDirs, d.fs)
  for (const p of first.remove) if (!allowed.has(p)) removal('purge', p, p)
  const whole = PURGE_KEEPS.filter(k => d.fs.lstat(join(home, k.entry)) !== null)
  // Stopping a bot writes its lock under the home: what appeared meanwhile goes too, then the folder.
  plan.remove.push({
    kind: 'home',
    label: first.kept.length || whole.length ? `anything written to ${home} while this ran (such as locks/)` : `${home} itself, with anything written to it while this ran (such as locks/)`,
    run: async () => {
      const now = purgeWalk(home, at, botDirs, d.fs)
      for (const p of now.remove) {
        if (!p.startsWith(home + '/')) throw new Error(`refused: ${p} is not in ${home}`)
        if (d.fs.lstat(p)?.isDirectory()) await d.fs.rmTree(p)
        else await d.fs.unlink(p)
      }
      if (!now.kept.length) await d.fs.rmdir(home)
      return now.remove.length ? [`also removed: ${now.remove.join(', ')}`] : []
    },
  })
  for (const k of whole) {
    const p = join(home, k.entry)
    plan.keep.push(`${p}: ${k.what}. --purge never removes it. Delete it yourself when you no longer want it: rm -rf "${p}"`)
  }
  const others = first.kept.filter(p => !whole.some(k => p === join(home, k.entry)))
  if (others.length) plan.keep.push(`${home}, only for the agent folders in it: ${others.join(', ')}`)
}

/**
 * What --purge takes from the home: every entry but PURGE_KEEPS, a bot's folder and the folders
 * leading to one. A link is an entry, never followed.
 */
function purgeWalk(home: string, realHome: string, botDirs: string[], fs: UninstallFs): { remove: string[]; kept: string[] } {
  const out = { remove: [] as string[], kept: [] as string[] }
  const walk = (dir: string, realDir: string) => {
    for (const e of entries(dir, fs)) {
      const p = join(dir, e)
      const r = join(realDir, e)
      const inside = botDirs.filter(b => b === r || b.startsWith(r + '/'))
      const st = fs.lstat(p)
      if ((dir === home && PURGE_KEEPS.some(k => k.entry === e)) || inside.includes(r)) out.kept.push(p)
      else if (inside.length && st?.isDirectory()) walk(p, r)
      else if (st) out.remove.push(p)
    }
  }
  walk(home, realHome)
  return out
}

/** The shortcuts `seeyourai bot new` noted it made (agents/shortcut.ts): where each is, and its note. */
async function notedShortcuts(home: string, fs: UninstallFs): Promise<{ at: string; note: string }[]> {
  const out: { at: string; note: string }[] = []
  for (const name of entries(join(home, 'shortcuts'), fs)) {
    const at = await notedShortcut(home, name)
    if (at) out.push({ at, note: join(home, 'shortcuts', name) })
  }
  return out
}

async function unloadLaunchd(label: string, d: UninstallDeps): Promise<void> {
  const loaded = () => serviceLoaded({ manager: 'launchd', id: label }, { uid: d.uid, exec: d.exec })
  if (!(await loaded())) return
  const target = `gui/${d.uid}/${label}`
  const r = await d.exec(['launchctl', 'bootout', target])
  // bootout can say "in progress" and still succeed: what counts is whether it is gone.
  for (let i = 0; await loaded(); i++) {
    if (i >= 20) throw new Error(`launchctl bootout ${target} did not unload it${r.stderr ? ` (${r.stderr})` : ''}; its file was kept`)
    await d.pause()
  }
}

async function disableUnit(file: string, d: UninstallDeps): Promise<void> {
  // No systemd --user here: nothing runs the file, which only has to go.
  if (!(await d.servicesUp())) return
  await assertUnitKeepsTmux(DAEMON_UNIT, { exec: d.exec, file })
  const r = await d.exec(['systemctl', '--user', 'disable', '--now', DAEMON_UNIT])
  if (r.code !== 0) throw new Error(`systemctl --user disable --now ${DAEMON_UNIT} failed${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}; its file was kept`)
}

/** Takes the tick's block out of the crontab as it is now; every other byte stays. */
async function removeCronTick(d: UninstallDeps): Promise<void> {
  const r = await d.exec(['crontab', '-l'])
  if (r.code !== 0) throw new Error(`crontab -l failed${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}; the crontab was not changed`)
  const left = withoutCronBlock(r.stdout)
  if (left === r.stdout) return
  // The tick was the whole crontab: there was none before it.
  const w = left.trim() === '' ? await d.exec(['crontab', '-r']) : await d.exec(['crontab', '-'], { stdin: left.endsWith('\n') ? left : `${left}\n` })
  if (w.code !== 0) throw new Error(`the crontab was not changed (exit ${w.code})${w.stderr.trim() ? `: ${w.stderr.trim()}` : ''}`)
}

async function removePathLines(rc: string, bindir: string, fs: UninstallFs): Promise<void> {
  const text = await fs.readFile(rc)
  const lines = pathLines(bindir)
  if (text === null || !text.includes(lines)) return
  const at = text.indexOf(lines)
  await fs.replaceFile(rc, text.slice(0, at) + text.slice(at + lines.length))
}

export interface Done {
  label: string
  ok: boolean
  /** Not run: an earlier step failed, and this one would take away what running it again needs. */
  skipped?: boolean
  /** What was done, or why it failed or was skipped. */
  said: string[]
}

/**
 * Runs the plan, in its order. A step that fails is reported and the rest still run, but for
 * those that would take away seeyourai itself (RETRY_NEEDS): those are skipped, so
 * `seeyourai uninstall` is still there to run again once the failure is fixed.
 */
export async function applyUninstall(plan: Plan): Promise<Done[]> {
  const out: Done[] = []
  for (const item of plan.remove) {
    const failed = out.find(x => !x.ok && !x.skipped)
    if (failed && RETRY_NEEDS.has(item.kind)) {
      out.push({ label: item.label, ok: false, skipped: true, said: [`skipped: "${failed.label}" failed, and this would take away what running seeyourai uninstall again needs`] })
      continue
    }
    try {
      out.push({ label: item.label, ok: true, said: (await item.run()) ?? [] })
    } catch (e) {
      out.push({ label: item.label, ok: false, said: [why(e)] })
    }
  }
  return out
}

/** The plan, as it is shown before anything is done. */
export function planText(plan: Plan, o: { purge: boolean }): string {
  const lines: string[] = []
  if (plan.remove.length) lines.push(`seeyourai uninstall${o.purge ? ' --purge' : ''} removes, in this order:`, ...plan.remove.map(i => `  - ${i.label}`))
  else lines.push('Nothing of seeyourai is installed here to remove.')
  if (plan.notes.length) lines.push('Left alone:', ...plan.notes.map(n => `  - ${n}`))
  if (plan.problems.length) lines.push('Could not be checked:', ...plan.problems.map(n => `  - ${n}`))
  if (plan.keep.length) lines.push('It keeps:', ...plan.keep.map(k => (k.startsWith('  ') ? `  ${k}` : `  - ${k}`)))
  return lines.join('\n') + '\n'
}

/** What was done; exit 1 when a step failed or something could not be checked. */
export function doneText(done: Done[], plan: Plan): { text: string; code: number } {
  const ok = done.filter(x => x.ok)
  const failed = done.filter(x => !x.ok && !x.skipped)
  const skipped = done.filter(x => x.skipped)
  const lines: string[] = []
  const list = (xs: Done[]) => xs.flatMap(x => [`  - ${x.label}`, ...x.said.map(s => `      ${s}`)])
  if (ok.length) lines.push('Removed:', ...list(ok))
  if (failed.length) lines.push('FAILED:', ...list(failed))
  if (skipped.length) lines.push('Skipped, so seeyourai is still here to run uninstall again:', ...skipped.map(x => `  - ${x.label}`))
  if (plan.problems.length) lines.push('Not checked:', ...plan.problems.map(p => `  - ${p}`))
  if (!failed.length && !plan.problems.length) lines.push(done.length ? 'seeyourai is uninstalled.' : 'Nothing was changed.')
  else if (failed.length) lines.push(`${failed.length} of ${done.length} steps failed (above)${skipped.length ? `, and ${skipped.length} after them were skipped` : ''}; run seeyourai uninstall again after fixing them.`)
  else lines.push('The rest is done.')
  return { text: lines.join('\n') + '\n', code: failed.length || plan.problems.length ? 1 : 0 }
}

/**
 * The whole command: the plan, then (unless a dry run) confirmation, then the steps. `confirm`:
 * asks the person; null = nobody is at a terminal, so it takes --yes.
 */
export async function uninstall(
  o: { purge: boolean; dryRun: boolean; yes: boolean },
  d: UninstallDeps,
  io: { out: (text: string) => void; confirm: ((question: string) => Promise<boolean>) | null },
): Promise<number> {
  const plan = await planUninstall({ purge: o.purge }, d)
  io.out(planText(plan, o))
  if (o.dryRun) {
    io.out('Dry run: nothing was changed.\n')
    return 0
  }
  if (!plan.remove.length) return plan.problems.length ? 1 : 0
  if (!o.yes) {
    if (!io.confirm) {
      io.out('Nothing was changed: run it again with --yes to remove these, or at a terminal to be asked.\n')
      return 1
    }
    if (!(await io.confirm('Remove all of this? [y/N] '))) {
      io.out('Nothing was changed.\n')
      return 1
    }
  }
  const { text, code } = doneText(await applyUninstall(plan), plan)
  io.out(text)
  return code
}

/** The declared bots, read as `seeyourai bot list` reads them. */
export async function declaredBotsHere(
  seeyouraiHome: string,
  o: { hasSession: (session: string) => Promise<boolean>; services: (name: string) => Promise<string[]> },
): Promise<BotHere[]> {
  const declared = (await readDeclared(botsDirOf(seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []
  const out: BotHere[] = []
  for (const { name, env } of declared) {
    const session = sessionOf(name, env)
    const unsure: string[] = []
    const running = await o.hasSession(session).catch(e => {
      unsure.push(`whether it runs could not be told (${why(e)})`)
      return false
    })
    const services = await o.services(name).catch(e => {
      unsure.push(`its services could not be listed (${why(e)})`)
      return [] as string[]
    })
    out.push({ name, dir: declaredBotDir(seeyouraiHome, name, env), session, running, services, ...(unsure.length ? { unsure } : {}) })
  }
  return out
}

/** `crontab -l` and the like with their output as it is: execCapture trims it, and the crontab must come back byte for byte. */
export async function execRaw(cmd: string[], o: { stdin?: string } = {}): Promise<ExecResult> {
  try {
    const p = Bun.spawn(cmd, { stdin: o.stdin === undefined ? 'ignore' : new Blob([o.stdin]), stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { code, stdout, stderr }
  } catch (err) {
    return { code: 127, stdout: '', stderr: why(err) }
  }
}

