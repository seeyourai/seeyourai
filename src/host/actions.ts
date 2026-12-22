// What the Steward may ask the dashboard to do besides changing the computer's defaults
// (maintainer-proposals.ts, docs/STEWARD.md): clean up (delete) and set one agent's config.
//
// The agent never does either. It names the change; the DAEMON checks it against the rules here,
// and applies it after the owner taps Yes (`propose`), or at once when every rule passes (`do`).
//
// DELETE never destroys: each path is MOVED into <home>/trash/<date>/<id>/ (a manifest of original
// paths beside it), undone by moving it back, and emptied by a daily sweep once it is 7 days old.
// AGENT-CONFIG goes through configSet/configUnset (what `seeyourai agent config` uses).
//
// Every applied, undone, kept or declined action is one line in <home>/maintainer-decisions.jsonl:
// the Steward reads it (`seeyourai internal steward history`) and `do` itself asks instead when the owner
// undid or declined something similar.

import { appendFile, cp, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { isMaintainerBot } from './store.ts'
import { isBillingKey, PERMISSIONS_KEY, CONTEXT_WINDOW_KEY, parseContextWindow } from '../agent-settings/launch.ts'
import { OWN_RESPONSIBILITY_KEY } from '../lib/bot/own-responsibility.ts'
import { AGENT_TUNING_KEYS, configSet, configUnset, protectedWrite } from '../agents/index.ts'

export type ActionKind = 'delete' | 'agent-config'
export const ACTION_KINDS: readonly ActionKind[] = ['delete', 'agent-config']

export const MAX_PATHS = 50
/** A path may grow this much between propose and apply (10%); more is refused as stale. */
export const GROWTH = 1.1
export const TRASH_DAYS = 7
/** `do` asks the owner instead above these. */
export const DO_MAX_PATHS = 20
export const DO_MAX_BYTES = 1024 ** 3
export const DECISIONS_FILE = 'maintainer-decisions.jsonl'

/** Wrong request or a refused one: `status` is the HTTP answer. */
export class ActionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

export interface DeleteItem {
  /** As asked, and its realpath (what is checked and moved). */
  path: string
  real: string
  kind: 'file' | 'dir'
  size: number
  /** Where it was moved to; set once applied. */
  trash?: string
}
export interface DeleteAction { kind: 'delete'; items: DeleteItem[]; total: number; trashId?: string; freed?: number }
export interface ConfigAction {
  kind: 'agent-config'
  agent: string
  set: Record<string, string>
  unset: string[]
  restart: boolean
  /** The values (null = not set) these keys had when it was proposed. */
  before: Record<string, string | null>
}
export type Action = DeleteAction | ConfigAction

export interface ActionEnv {
  home: string
  userHome?: string
  tmp?: string
  /** Folders the framework puts builder worktrees in. */
  worktreeRoots?: string[]
  restartAgent?: (agent: string) => Promise<{ ok: boolean; error?: string }>
  now?: number
}

let restarter: ActionEnv['restartAgent']
/** The daemon registers the restart every "restart this agent" path uses. */
export const setAgentRestarter = (fn: ActionEnv['restartAgent']): void => { restarter = fn }

export function knownWorktreeRoots(): string[] {
  const projects = process.env.PROJECTS_DIR ?? join(homedir(), 'Development')
  return [process.env.WORKTREES_DIR ?? join(projects, '.worktrees')]
}

export const sizeWords = (n: number): string =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`

// ---- delete: the path rules ---------------------------------------------------------------

const rp = async (p: string): Promise<string> => realpath(p).catch(() => normalize(p))
const under = (p: string, root: string): boolean => p.startsWith(root.endsWith(sep) ? root : root + sep)

function agentFolders(home: string): string[] {
  const out: string[] = []
  try {
    const dir = botsDirOf(home)
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.env')) continue
      const name = f.slice(0, -4)
      const raw = parseEnvFile(readFileSync(join(dir, f), 'utf8'))
      try { out.push(declaredBotDir(home, name, raw)) } catch { /* none */ }
    }
  } catch { /* no agents */ }
  return out
}

/** Why this (already resolved) path may not be moved to the trash, or null. */
async function pathRefusal(real: string, env: ActionEnv): Promise<string | null> {
  const home = await rp(env.home)
  const userHome = await rp(env.userHome ?? homedir())
  const tmp = await rp(env.tmp ?? tmpdir())
  const worktrees = await Promise.all((env.worktreeRoots ?? knownWorktreeRoots()).map(rp))
  const inWorktree = worktrees.some(w => under(real, w))
  const segs = real.split(sep)
  for (const sys of ['/Applications', '/System', '/Library', join(userHome, 'Library')]) {
    if (real === sys || under(real, sys)) return `${real} is a system or application folder`
  }
  if (real === userHome || userHome.startsWith(real + sep)) return `${real} is your home folder or above it`
  if (real === home || real === tmp) return `${real} is a whole folder cleanup never empties; name what is inside it`
  if (segs.includes('memory') || segs.includes('.claude')) return `${real} is part of an agent's brain or its Claude settings`
  const rel = under(real, home) ? real.slice(home.length + 1).split(sep) : null
  for (const f of agentFolders(env.home)) {
    const folder = await rp(f)
    // An agent's working files under <home>/data/<agent>/ may be cleaned (never the folder itself).
    if (rel && rel[0] === 'data' && rel.length >= 3 && folder === join(home, 'data', rel[1]!)) continue
    if (real === folder || under(real, folder) || under(folder, real)) return `${real} is an agent's own folder`
  }
  if (segs.includes('.git') && !inWorktree) return `${real} is inside a .git folder that is not in a known worktree`
  if (rel) return homeRefusal(real, rel, home)
  if (under(real, tmp) || inWorktree) return null
  return `${real} is not in the seeyourai folder, the temp folder or a known worktree folder`
}

/** What inside the seeyourai home may be cleaned: an ALLOW list. Everything else (credentials, providers, billing, bin, auth, bots, channels, mail, tls, config, the home's own files …) is refused. */
async function homeRefusal(real: string, rel: string[], home: string): Promise<string | null> {
  const [top, second, third] = rel
  const never = `${real} is in the seeyourai ${top} folder, which cleanup never touches`
  switch (top) {
    case 'logs': case 'cache': return rel.length >= 2 ? null : `${real} is a whole folder cleanup never empties; name what is inside it`
    case 'runtime': {
      if (rel.length < 2) return `${real} is a whole folder cleanup never empties; name what is inside it`
      const cur = await readlink(join(home, 'runtime', 'current')).catch(() => null)
      if (second === 'current' || (cur !== null && basename(cur) === second)) return `${real} is the current runtime build, which is in use`
      return null
    }
    case 'jobs': return rel.length >= 3 && third === 'output' ? null : `${real} is not a job's output folder (only jobs/<id>/output may be cleaned)`
    case 'data':
      if (rel.length < 3) return `${real} is an agent's own folder`
      // Texts the owner took out of an agent's memory (brain/flag.ts, and the brain page's): the only copy.
      return third === 'flagged-notes' || third === 'owner-changes' ? `${real} holds notes the owner took back from an agent, which cleanup never touches` : null
    case 'instances': {
      if (rel.length !== 2) return `${real} is in the seeyourai instances folder: name an ended instance's run file`
      const m = /^(i-[0-9a-f]{8})(?:\.|$)/.exec(second!)
      if (!m) return `${real} is not an instance run file`
      const rec = await readFile(join(home, 'instances', `${m[1]}.json`), 'utf8').then(t => JSON.parse(t) as { state?: unknown }).catch(() => null)
      return rec && rec.state === 'running' ? `${real} belongs to an instance that is still running` : null
    }
    default:
      return rel.length === 1 ? `${real} is one of the install's own files` : never
  }
}

async function walkSize(p: string, budget = { n: 0 }): Promise<number> {
  const st = await lstat(p)
  if (!st.isDirectory()) return st.size
  if (++budget.n > 200_000) throw new ActionError(`${p} has too many files to measure`)
  let total = 0
  for (const e of await readdir(p)) total += await walkSize(join(p, e), budget)
  return total
}

/** One path, checked and measured. Throws ActionError with what is wrong. */
export async function inspectPath(raw: unknown, env: ActionEnv): Promise<DeleteItem> {
  if (typeof raw !== 'string' || !raw) throw new ActionError('a path is empty')
  if (!isAbsolute(raw)) throw new ActionError(`${raw}: paths must be absolute`)
  if (/[*?[\]{}\0\n\r]/.test(raw)) throw new ActionError(`${raw}: no globs or special characters; name the exact path`)
  if (raw.split(sep).includes('..')) throw new ActionError(`${raw}: no ".." in a path`)
  const path = normalize(raw).replace(/(.)\/+$/, '$1')
  // A path that is never allowed is refused as such, whether or not it is on this computer (on Linux there is no /Applications).
  const named = await pathRefusal(path, env)
  if (named) throw new ActionError(named, 403)
  const st = await lstat(path).catch(() => null)
  if (!st) throw new ActionError(`${path} does not exist`, 404)
  if (st.isSymbolicLink()) throw new ActionError(`${path} is a symbolic link; name what it points at, if that is meant`)
  const real = await realpath(path)
  const why = await pathRefusal(real, env)
  if (why) throw new ActionError(why, 403)
  return { path, real, kind: st.isDirectory() ? 'dir' : 'file', size: await walkSize(real) }
}

export async function buildDelete(paths: unknown, env: ActionEnv): Promise<DeleteAction> {
  if (!Array.isArray(paths) || !paths.length) throw new ActionError('paths: a list of the exact paths to clean up')
  if (paths.length > MAX_PATHS) throw new ActionError(`${paths.length} paths; at most ${MAX_PATHS} in one proposal`)
  const items: DeleteItem[] = []
  for (const p of paths) {
    const it = await inspectPath(p, env)
    if (items.some(x => x.real === it.real)) continue
    items.push(it)
  }
  // A path inside another in the list is not moved twice.
  const kept = items.filter(a => !items.some(b => b !== a && under(a.real, b.real)))
  return { kind: 'delete', items: kept, total: kept.reduce((n, i) => n + i.size, 0) }
}

/** The card's question: what is moved, and how much. */
export function deleteText(a: DeleteAction): string {
  const head = `Move ${a.items.length === 1 ? '1 item' : `${a.items.length} items`} to the trash (${sizeWords(a.total)}): `
  const names: string[] = []
  let room = 190 - head.length - 12
  for (const i of a.items) {
    if (room - i.real.length - 2 < 0) break
    names.push(i.real)
    room -= i.real.length + 2
  }
  const more = a.items.length - names.length
  return `${head}${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}?`
}

/** Before any move: every path is still the same kind, resolves the same, and has not grown past 10%. */
export async function checkDeleteFresh(a: DeleteAction, env: ActionEnv): Promise<void> {
  for (const it of a.items) {
    const now = await inspectPath(it.path, env).catch(e => { throw new ActionError(`${it.path}: ${e instanceof Error ? e.message : String(e)}`, 409) })
    if (now.real !== it.real) throw new ActionError(`${it.path} now resolves somewhere else; ask again`, 409)
    if (now.kind !== it.kind) throw new ActionError(`${it.path} is now a ${now.kind}, not a ${it.kind}; ask again`, 409)
    if (now.size > it.size * GROWTH) throw new ActionError(`${it.path} is bigger than when it was proposed (${sizeWords(it.size)} then, ${sizeWords(now.size)} now); ask again`, 409)
  }
}

// ---- the trash --------------------------------------------------------------------------

export const trashRoot = (home: string): string => join(home, 'trash')
const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10)

async function move(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await cp(from, to, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false })
    await rm(from, { recursive: true, force: true })
  }
}

/** The root (already resolved) an item sits under: the seeyourai home, the temp folder or a worktree folder. */
async function rootOf(real: string, env: ActionEnv): Promise<string> {
  const roots = [await rp(env.home), await rp(env.tmp ?? tmpdir()), ...(await Promise.all((env.worktreeRoots ?? knownWorktreeRoots()).map(rp)))]
  const root = roots.find(r => under(real, r))
  if (!root) throw new ActionError(`${real} is not in a folder cleanup may touch`, 403)
  return root
}

/**
 * Right before ONE move: no component from the allowed root down is a symbolic link, the path still
 * resolves to what was checked, and the path rules still pass. A component swapped to a link after
 * the proposal is refused here, for each item, not once for all of them.
 */
async function checkBeforeMove(it: DeleteItem, env: ActionEnv): Promise<void> {
  const root = await rootOf(it.real, env)
  const parts = it.real.slice(root.length + 1).split(sep)
  let cur = root
  for (const part of parts) {
    cur = join(cur, part)
    const st = await lstat(cur).catch(() => null)
    if (!st) throw new ActionError(`${it.path} is gone; ask again`, 409)
    if (st.isSymbolicLink()) throw new ActionError(`${cur} is now a symbolic link; nothing was moved`, 409)
  }
  if ((await realpath(it.path).catch(() => '')) !== it.real) throw new ActionError(`${it.path} now resolves somewhere else; ask again`, 409)
  const why = await pathRefusal(it.real, env)
  if (why) throw new ActionError(why, 403)
}

/** Moves each path into the trash. All are checked first, and each again right before it moves. Returns the action with `trash` set on each item. */
export async function applyDelete(a: DeleteAction, id: string, env: ActionEnv): Promise<DeleteAction> {
  const now = env.now ?? Date.now()
  await checkDeleteFresh(a, env)
  const dir = join(trashRoot(env.home), dayOf(now), id)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const moved: DeleteItem[] = []
  try {
    for (const [n, it] of a.items.entries()) {
      const to = join(dir, `${n}-${basename(it.real)}`)
      await checkBeforeMove(it, env)
      await move(it.real, to)
      moved.push({ ...it, trash: to })
    }
  } catch (e) {
    for (const m of moved) await move(m.trash!, m.real).catch(() => {})
    const msg = e instanceof ActionError ? e.message : `could not move everything to the trash (${e instanceof Error ? e.message : String(e)})`
    throw new ActionError(`${msg}; what was moved is back`, e instanceof ActionError ? e.status : 500)
  }
  await writeManifest(dir, id, now, moved)
  return { ...a, items: moved, trashId: id, freed: moved.reduce((n, i) => n + i.size, 0) }
}

async function writeManifest(dir: string, id: string, at: number, items: DeleteItem[], held = false): Promise<void> {
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ id, at, ...(held ? { held: true } : {}), items: items.map(({ path, real, kind, size, trash }) => ({ path, real, kind, size, trash })) }, null, 2) + '\n', { mode: 0o600 })
}

export interface UndoResult {
  /** Items put back. */
  restored: DeleteItem[]
  /** Items that could not be, and why; they stay in the trash, the manifest names only them, and the sweep holds them. */
  failed: { item: DeleteItem; why: string }[]
}

/**
 * Puts items back one by one. One that cannot go back (the place is taken again, the trash is gone, the
 * place is no longer allowed) does not stop the others: it is reported and left in the trash with the
 * manifest intact, so a later Undo retries just those. Held against the 7-day sweep until then.
 */
export async function undoDelete(a: DeleteAction, env: ActionEnv): Promise<UndoResult> {
  const root = await rp(trashRoot(env.home))
  const restored: DeleteItem[] = []
  const failed: UndoResult['failed'] = []
  for (const it of a.items) {
    try {
      if (!it.trash || !(await lstat(it.trash).then(() => true, () => false))) throw new ActionError('the trash is already emptied, so this cannot be undone', 409)
      if (!under(await rp(it.trash), root)) throw new ActionError('this does not point into the trash', 403)
      if (await lstat(it.real).then(() => true, () => false)) throw new ActionError(`${it.real} exists again; it stays in the trash`, 409)
      const parent = await rp(dirname(it.real))
      const target = join(parent, basename(it.real))
      const why = await pathRefusal(target, env)
      if (why) throw new ActionError(why, 403)
      await mkdir(parent, { recursive: true })
      await move(it.trash, target)
      restored.push(it)
    } catch (e) {
      failed.push({ item: it, why: e instanceof Error ? e.message : String(e) })
    }
  }
  const first = a.items.find(i => i.trash)?.trash
  if (first) {
    const dir = dirname(first)
    if (!failed.length) await rm(dir, { recursive: true, force: true })
    else await writeManifest(dir, a.trashId ?? basename(dir), env.now ?? Date.now(), failed.map(f => f.item), true).catch(() => {})
  }
  return { restored, failed }
}

/** Empties trash older than TRASH_DAYS. Returns how many actions' folders were removed. */
export async function sweepTrash(home: string, now = Date.now()): Promise<number> {
  let removed = 0
  const root = trashRoot(home)
  const realRoot = await realpath(root).catch(() => null)
  if (!realRoot) return 0
  // Only real folders inside the trash, each with our own manifest: a link planted in the trash (to the home
  // folder, say) is never followed, and a folder this code did not write is never removed.
  const realDirIn = async (p: string): Promise<boolean> => {
    const st = await lstat(p).catch(() => null)
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return false
    const rp = await realpath(p).catch(() => null)
    return rp !== null && rp.startsWith(realRoot + sep)
  }
  for (const day of await readdir(root).catch(() => [] as string[])) {
    const dayDir = join(root, day)
    if (!(await realDirIn(dayDir))) continue
    for (const id of await readdir(dayDir).catch(() => [] as string[])) {
      const dir = join(dayDir, id)
      if (!(await realDirIn(dir))) continue
      const mf = join(dir, 'manifest.json')
      const mst = await lstat(mf).catch(() => null)
      if (!mst || !mst.isFile()) continue
      let at = NaN
      try {
        const m = JSON.parse(await readFile(mf, 'utf8')) as { at?: unknown; held?: unknown }
        if (m.held === true) continue // an Undo that partly failed: kept until the owner decides
        at = Number(m.at)
      } catch { continue }
      if (!Number.isFinite(at) || now - at <= TRASH_DAYS * 86_400_000) continue
      await rm(dir, { recursive: true, force: true })
      removed++
    }
    if (!(await readdir(dayDir).catch(() => ['x'])).length) await rm(dayDir, { recursive: true, force: true })
  }
  return removed
}

let lastSweep = 0
/** The daemon's tick: the sweep, at most once a day. */
export async function sweepTrashDaily(home: string, now = Date.now()): Promise<void> {
  if (now - lastSweep < 86_400_000) return
  lastSweep = now
  await sweepTrash(home, now)
}

// ---- agent-config -------------------------------------------------------------------------

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const SECRET_LOOK = /TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL|AUTH/i

/** Why this key may not be proposed, or null. */
export function configKeyRefusal(key: string): string | null {
  if (!KEY_RE.test(key)) return `${key}: not a variable name`
  if (!AGENT_TUNING_KEYS.has(key) && SECRET_LOOK.test(key)) return `${key} looks like a secret; the Steward never sets those`
  if (/^TELEGRAM_|ACCESS/i.test(key)) return `${key} is about who may reach the agent; only the owner changes that`
  if (key === 'BOT_CMD') return 'a launch command can run anything: the Steward never changes it, whether it acts or asks; the owner does, in Settings'
  if (isBillingKey(key) || key === OWN_RESPONSIBILITY_KEY || key === PERMISSIONS_KEY || key === 'BOT_ROLE') return `${key} is the owner's alone`
  if (!AGENT_TUNING_KEYS.has(key)) return `${key} is not one the Steward may set (${[...AGENT_TUNING_KEYS].join(', ')})`
  return null
}

async function declared(home: string, agent: string): Promise<Record<string, string>> {
  const f = botEnvPath(botsDirOf(home), agent)
  if (!existsSync(f)) throw new ActionError(`no such agent: ${agent}`, 404)
  return parseEnvFile(await readFile(f, 'utf8')) as Record<string, string>
}

export async function buildConfig(i: { agent: unknown; set: unknown; unset: unknown; restart: unknown }, env: ActionEnv): Promise<ConfigAction> {
  const agent = typeof i.agent === 'string' ? i.agent.trim() : ''
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(agent)) throw new ActionError('agent: the agent to change')
  if (isMaintainerBot(env.home, agent)) throw new ActionError('the Steward does not change its own config; only the owner does, in Settings', 403)
  const rec = (i.set && typeof i.set === 'object' && !Array.isArray(i.set) ? i.set : {}) as Record<string, unknown>
  const unset = Array.isArray(i.unset) ? i.unset : []
  if (!Object.keys(rec).length && !unset.length) throw new ActionError('say what to change: KEY=VALUE, or --unset KEY')
  if (Object.keys(rec).length + unset.length > 10) throw new ActionError('at most 10 variables in one proposal')
  const now = await declared(env.home, agent)
  const set: Record<string, string> = {}
  const before: Record<string, string | null> = {}
  for (const [k, v] of Object.entries(rec)) {
    const why = configKeyRefusal(k)
    if (why) throw new ActionError(why, 403)
    if (typeof v !== 'string' || v.length > 80 || /[\0\n\r]/.test(v)) throw new ActionError(`${k}: a value of one line, at most 80 characters`)
    if (k === CONTEXT_WINDOW_KEY) { try { parseContextWindow(v) } catch (e) { throw new ActionError(`${k}: ${e instanceof Error ? e.message : String(e)}`) } }
    const w = protectedWrite(now, k, v)
    if (w) throw new ActionError(w, 403)
    set[k] = v
    before[k] = now[k] ?? null
  }
  const keys: string[] = []
  for (const k of unset) {
    if (typeof k !== 'string') throw new ActionError('--unset takes a variable name')
    const why = configKeyRefusal(k)
    if (why) throw new ActionError(why, 403)
    if (k in set) throw new ActionError(`${k} is both set and unset`)
    const w = protectedWrite(now, k, null)
    if (w) throw new ActionError(w, 403)
    keys.push(k)
    before[k] = now[k] ?? null
  }
  if (Object.entries(set).every(([k, v]) => before[k] === v) && keys.every(k => before[k] === null)) throw new ActionError('that is already how this agent is set', 409)
  const action: ConfigAction = { kind: 'agent-config', agent, set, unset: keys, restart: i.restart === true, before }
  // The card shows every value in full, never cut: a change too long for the card is refused.
  if (configText(action).length > CONFIG_TEXT_MAX) throw new ActionError(`this change is too long to show in full on one card (${configText(action).length} characters, at most ${CONFIG_TEXT_MAX}); propose fewer variables at a time`)
  return action
}

/** What the card (and its receipt) can show of a config change: all of it. */
export const CONFIG_TEXT_MAX = 150

export function configText(a: ConfigAction): string {
  const parts = [...Object.entries(a.set).map(([k, v]) => `set ${k} to ${v}`), ...a.unset.map(k => `unset ${k}`)]
  return `For ${a.agent}: ${parts.join(', ')}${a.restart ? ', then restart it' : ''}?`
}

/** Before applying: every key still has the value it had when proposed (else the Yes is stale). */
export async function checkConfigFresh(a: ConfigAction, env: ActionEnv): Promise<void> {
  const now = await declared(env.home, a.agent)
  for (const [k, v] of Object.entries(a.before)) {
    if ((now[k] ?? null) !== v) throw new ActionError(`${k} of ${a.agent} changed since this was proposed; ask again`, 409)
  }
}

/** The same code path `seeyourai agent config` uses; then the restart when asked. Returns a line for the receipt. */
export async function applyConfig(a: ConfigAction, env: ActionEnv): Promise<string> {
  await checkConfigFresh(a, env)
  const botsDir = botsDirOf(env.home)
  for (const [k, v] of Object.entries(a.set)) await configSet(botsDir, a.agent, k, v)
  for (const k of a.unset) await configUnset(botsDir, a.agent, k)
  if (!a.restart) return 'It takes effect when the agent next restarts.'
  const restart = env.restartAgent ?? restarter
  if (!restart) return 'Saved, but this dashboard cannot restart agents: it takes effect at the next restart.'
  const r = await restart(a.agent).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))
  return r.ok ? `${a.agent} was restarted.` : `Saved, but the restart failed (${r.error ?? 'unknown'}): it takes effect at the next restart.`
}

/** Puts each key back, if it still has what was set. */
export async function undoConfig(a: ConfigAction, env: ActionEnv): Promise<void> {
  const now = await declared(env.home, a.agent)
  for (const k of [...Object.keys(a.set), ...a.unset]) {
    const set = k in a.set ? a.set[k]! : null
    if ((now[k] ?? null) !== set) throw new ActionError(`${k} of ${a.agent} was changed again since; nothing was undone`, 409)
  }
  const botsDir = botsDirOf(env.home)
  for (const [k, v] of Object.entries(a.before)) {
    if (v === null) await configUnset(botsDir, a.agent, k)
    else await configSet(botsDir, a.agent, k, v)
  }
}

// ---- what the owner did: the history ------------------------------------------------------

export type DecisionEvent = 'applied' | 'declined' | 'undone' | 'kept'
export interface Decision {
  at: string
  id: string
  kind: 'settings' | ActionKind
  event: DecisionEvent
  /** auto = done at once by `do`; tap = the owner's Yes. */
  how: 'auto' | 'tap'
  paths?: string[]
  agent?: string
  keys?: string[]
  why?: string
  freed?: number
}

export async function appendDecision(home: string, d: Omit<Decision, 'at'>, now = Date.now()): Promise<void> {
  await mkdir(home, { recursive: true })
  await appendFile(join(home, DECISIONS_FILE), JSON.stringify({ at: new Date(now).toISOString(), ...d }) + '\n', { mode: 0o600 })
}

export function readDecisions(home: string, kind?: string): Decision[] {
  let text = ''
  try { text = readFileSync(join(home, DECISIONS_FILE), 'utf8') } catch { return [] }
  const out: Decision[] = []
  for (const l of text.split('\n')) {
    try { const d = JSON.parse(l) as Decision; if (d && typeof d.id === 'string' && (!kind || d.kind === kind)) out.push(d) } catch { /* skip */ }
  }
  return out
}

export const decisionLine = (d: Decision): string =>
  `${d.at.slice(0, 16).replace('T', ' ')} ${d.event.padEnd(8)} ${d.how === 'auto' ? 'by itself' : 'you tapped'} ${d.kind}: ${[...(d.paths ?? []), ...(d.agent ? [`${d.agent} ${(d.keys ?? []).join(',')}`] : (d.keys ?? []))].join(' ')}${d.why ? ` (${d.why})` : ''}`

const related = (a: string, b: string): boolean => a === b || under(a, b) || under(b, a) || dirname(a) === dirname(b)

/** Has the owner undone or declined something like this? Then `do` asks instead. Returns the line, or null. */
export function similarRefusal(home: string, subject: { kind: 'settings' | ActionKind; paths?: string[]; agent?: string; keys?: string[] }): string | null {
  for (const d of readDecisions(home, subject.kind)) {
    if (d.event !== 'undone' && d.event !== 'declined') continue
    if (subject.kind === 'delete' && (subject.paths ?? []).some(p => (d.paths ?? []).some(q => related(p, q)))) return `you ${d.event === 'undone' ? 'undid' : 'declined'} a similar cleanup on ${d.at.slice(0, 10)}`
    if (subject.kind !== 'delete' && (d.agent ?? '') === (subject.agent ?? '') && (subject.keys ?? []).some(k => (d.keys ?? []).includes(k))) return `you ${d.event === 'undone' ? 'undid' : 'declined'} a similar change on ${d.at.slice(0, 10)}`
  }
  return null
}

/** Why `do` asks instead of acting (beyond the rules that refuse outright), or null. */
export function askInstead(home: string, a: Action): string | null {
  if (a.kind === 'delete') {
    if (a.items.length > DO_MAX_PATHS) return `${a.items.length} items is a lot to move without asking`
    if (a.total > DO_MAX_BYTES) return `${sizeWords(a.total)} is a lot to move without asking`
    return similarRefusal(home, { kind: 'delete', paths: a.items.map(i => i.real) })
  }
  if (a.restart) return 'a restart cannot be undone'
  return similarRefusal(home, { kind: 'agent-config', agent: a.agent, keys: [...Object.keys(a.set), ...a.unset] })
}

export const actionText = (a: Action): string => (a.kind === 'delete' ? deleteText(a) : configText(a))
export const decisionSubject = (a: Action): Pick<Decision, 'paths' | 'agent' | 'keys'> =>
  a.kind === 'delete' ? { paths: a.items.map(i => i.real) } : { agent: a.agent, keys: [...Object.keys(a.set), ...a.unset] }
