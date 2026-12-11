// `seeyourai agent move <agent> [--to DIR] [--dry-run]`: put an agent's folder somewhere else, by default
// directly inside the brain folder (`<brain>/<agent name>`). Everything that depends on the folder's path
// moves with it, in this order, with the agent's lock held from stop to start:
//   1. stop it, wait, and check it stayed stopped (a service may start it again);
//   2. the folder (a rename; across disks it is copied, checked, then removed);
//   3. BOT_DIR in its declaration; a service file whose WorkingDirectory was the old folder;
//   4. Claude Code's session folder, in the AGENT's own config dir (<projects root>/<real path, escaped>);
//   5. its tool's folder trust (Antigravity, Codex, Grok Build) and Grok's session folder;
//   6. old `<brain>/bots/<id>` links that pointed at the old folder;
//   7. if the new folder is inside a git repo: the lines autosync should ignore (written only with --gitignore).
// Its data (~/.seeyourai/data/<agent>), mail, board and logs are keyed by NAME, so they stay. A failure after
// the folder moved puts everything back. Codex's resume history stays under the old path (its store is not
// keyed by folder in a way we can move safely). Everything outside the agent's folder is injected.

import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, symlink, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { legacyBotsDirOf } from '../core/brain-root.ts'
import { expandTilde } from '../core/paths.ts'
import { cwdKeys, escapeCwd, projectsRoot as defaultProjectsRoot } from '../claude/transcript.ts'
import { trustAgyWorkspace } from '../harness/agy-trust.ts'
import { moveGrokSessions, trustCodexFolder, trustGrokFolder } from '../harness/provider-trust.ts'
import { setLiveEnvLine, parseEnvFile } from './env-file.ts'

export class MoveError extends Error {}

export interface AgentMoveOpts {
  /** The declaration file (<home>/bots/<name>.env). */
  envPath: string
  name: string
  /** The folder to move to; default `<brain>/<name>`. */
  to?: string
  brain: string
  /** Print the plan, change nothing. */
  dry?: boolean
  /** The owner's home folder (where ~/.codex, ~/.grok, ~/.gemini are). */
  userHome: string
  /** The AGENT's Claude Code projects folder (a provider agent keeps its own); default: the caller's. */
  projectsRoot?: string
  /** claude-code | antigravity | grok | codex | claude-agent-sdk. */
  harness: string
  /** Trust the repo root when the new folder is in a repo and the tool keys trust by it (default: refuse). */
  trustRepoRoot?: boolean
  /** Add the runtime folders to the target repo's .gitignore (default: print the lines). */
  gitignore?: boolean
  hasSession: () => Promise<boolean>
  /** Stop the agent (and what would start it again). Called with its lock held. */
  stop: () => Promise<void>
  /** true = it is still stopped after waiting a while. */
  stayedStopped: () => Promise<boolean>
  /** Start it again; returns what it did. Called with its lock held. */
  start: () => Promise<string[]>
  /** Runs `fn` with the agent's lock held (default: just runs it). */
  lock?: <T>(fn: () => Promise<T>) => Promise<T>
  /** The agent's OS service files (launchd plist / systemd unit). */
  serviceFiles?: () => Promise<string[]>
  /** Antigravity's trust step (default: the real one, under userHome). */
  trustAgy?: (home: string, dir: string) => Promise<void>
  /** Test hook: pretend `rename` crosses disks. */
  renameFolder?: (from: string, to: string) => Promise<void>
}

const isExdev = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'EXDEV'
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const kindOf = async (p: string) => lstat(p).catch(() => null)
const real = async (p: string): Promise<string> => realpath(p).catch(() => p)

/** Is `child` the same folder as `parent` or inside it? Compared as relative paths. */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** The nearest folder at or above `dir` that has a `.git`, or null. */
export function gitTopOf(dir: string): string | null {
  for (let cur = resolve(dir); ; cur = dirname(cur)) {
    if (existsSync(join(cur, '.git'))) return cur
    if (dirname(cur) === cur) return null
  }
}

/** Every path under `dir` with its kind, size and mode, to compare a copy with its source. */
async function listing(dir: string, sub = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(join(dir, sub), { withFileTypes: true })) {
    const rel = join(sub, e.name)
    const s = await lstat(join(dir, rel))
    if (e.isDirectory()) out.push(`d ${rel} ${s.mode & 0o7777}`, ...(await listing(dir, rel)))
    else if (e.isSymbolicLink()) out.push(`l ${rel} ${await readlink(join(dir, rel))}`)
    else out.push(`f ${rel} ${s.size} ${s.mode & 0o7777}`)
  }
  return out.sort()
}

interface Relocated { how: 'renamed' | 'copied'; leftover: boolean }

/** Rename; across disks, copy, check the copy (kind, size, mode) against the source, and only then remove the source. */
async function relocate(from: string, to: string, ren: (a: string, b: string) => Promise<void>): Promise<Relocated> {
  try {
    await ren(from, to)
    return { how: 'renamed', leftover: false }
  } catch (e) {
    if (!isExdev(e)) throw e
  }
  try {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
    const [a, b] = [await listing(from), await listing(to)]
    if (a.length !== b.length || a.some((l, i) => l !== b[i])) throw new Error('the copy does not match the original')
  } catch (e) {
    await rm(to, { recursive: true, force: true }).catch(() => {}) // only what this made
    throw new MoveError(`could not copy the folder (${msg(e)}); the original was left as it was`)
  }
  const gone = await rm(from, { recursive: true, force: true }).then(() => true, () => false)
  return { how: 'copied', leftover: !gone }
}

/** The runtime folders a provider keeps in an agent folder, as repo-relative paths that exist in `dir`. */
const RUNTIME = ['.codex', '.grok', '.gemini', '.claude/skills', '.agents/skills']
const runtimeIn = (dir: string): string[] => RUNTIME.filter(r => existsSync(join(dir, r)))

/** The plist's or unit's WorkingDirectory rewritten from `old` to `next`, or null when it is not `old`. */
export function rewriteWorkingDir(content: string, old: string, next: string): string | null {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const plist = new RegExp(`(<key>\\s*WorkingDirectory\\s*</key>\\s*<string>)(${[old, esc(old)].map(v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(</string>)`)
  if (plist.test(content)) return content.replace(plist, (_m, a: string, _b: string, c: string) => `${a}${esc(next)}${c}`)
  const unit = new RegExp(`^(WorkingDirectory\\s*=\\s*-?)${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm')
  if (unit.test(content)) return content.replace(unit, (_m, a: string) => `${a}${next}`)
  return null
}

export async function moveAgentTo(o: AgentMoveOpts): Promise<string[]> {
  const out: string[] = []
  const text = await readFile(o.envPath, 'utf8').catch(() => null)
  if (text === null) throw new MoveError(`no declaration for ${o.name}`)
  const cur = parseEnvFile(text).BOT_DIR?.trim()
  if (!cur) throw new MoveError(`${o.name} has no BOT_DIR`)
  const src = resolve(expandTilde(cur, o.userHome))
  if (!isAbsolute(src)) throw new MoveError('its folder is not a full path')
  const target = resolve(expandTilde(o.to ?? join(o.brain, o.name), o.userHome))
  const [sk, tk] = [await kindOf(src), await kindOf(target)]
  if (!sk) throw new MoveError(`its folder ${src} is not there`)
  if (sk.isSymbolicLink()) throw new MoveError(`its folder ${src} is a link; move the real folder by hand`)
  if (!sk.isDirectory()) throw new MoveError(`${src} is not a folder`)
  if (src === target) throw new MoveError('it is already there')
  if (tk) throw new MoveError(`${target} already exists; nothing was changed`)
  if (isInside(src, target)) throw new MoveError('the new folder cannot be inside its current one')
  if (existsSync(join(src, '.git'))) throw new MoveError(`${src} is a git repository of its own; moving it into another folder is a call for you to make by hand`)

  const oldReal = await real(src)
  const oldKeys = [...new Set([src, oldReal])]
  const root = o.projectsRoot ?? defaultProjectsRoot()
  const sessFrom = cwdKeys(src).map(k => join(root, k)).find(p => existsSync(p)) ?? null
  const running = await o.hasSession()
  const top = gitTopOf(dirname(target))
  const keyedByRoot = o.harness === 'codex' || o.harness === 'grok'
  if (top && keyedByRoot && !o.trustRepoRoot) {
    throw new MoveError(`${target} is inside the git repository ${top}, and ${o.harness === 'codex' ? 'Codex' : 'Grok Build'} trusts a folder in a repository by the repository's root, which would trust everything in it. Nothing was changed. Move it outside a repository, or pass --trust-repo-root to trust ${top}.`)
  }
  const runtime = runtimeIn(src)
  const ignoreLines = top ? runtime.map(r => `/${relative(top, join(target, r)).split(sep).join('/')}`) : []

  out.push(`${running ? 'stop it (and wait), then ' : ''}move ${src} to ${target}`, `point BOT_DIR at ${target}`)
  out.push(sessFrom ? `move its Claude Code session history to match the new path (${root})` : 'leave Claude Code session history alone (none found)')
  if (o.harness === 'antigravity') out.push('trust the new folder in Antigravity')
  if (o.harness === 'codex') out.push(`add the new folder to ~/.codex/config.toml with the old entry's trust level${top ? ` (for the repository root ${top})` : ''}; Codex's resume history stays under the old path`)
  if (o.harness === 'grok') out.push(`add the new folder to ~/.grok/trusted_folders.toml if the old one was trusted${top ? ` (for the repository root ${top})` : ''}, and move its ~/.grok/sessions folder`)
  out.push('point a service file whose WorkingDirectory is the old folder at the new one, if there is one')
  if (top) {
    out.push(`WARNING: ${target} will be inside the git repository ${top}. Claude Code's auto-memory and project settings follow the git root, not this folder.`)
    out.push(ignoreLines.length ? `note autosync would commit the provider folders in it; ${o.gitignore ? 'add these to' : 'print these lines to add to'} ${join(top, '.gitignore')}${o.gitignore ? '' : ' (--gitignore writes them)'}:\n    ${ignoreLines.join('\n    ')}` : 'note it has no provider runtime folders (.codex, .grok, .claude/skills) to ignore')
  }
  out.push(...[`remove old ${legacyBotsDirOf(o.brain)}/<id> links that point at the old folder`])
  if (running) out.push('start it again')
  if (o.dry) return out.map(l => (/^(WARNING|note )/.test(l) ? l : `would ${l}`))

  const lock = o.lock ?? (fn => fn())
  return lock(async () => {
    if (running) {
      await o.stop()
      if (await o.hasSession()) throw new MoveError('it is still running; nothing was changed')
      if (!(await o.stayedStopped())) throw new MoveError('something started it again right after it stopped (a service); nothing was changed')
    }
    const done: string[] = []
    const undos: (() => Promise<void>)[] = []
    let folderMoved = false
    let envWritten = false
    let relocated: Relocated | null = null
    const keep = (await lstat(o.envPath)).mode & 0o7777
    const writeEnv = (t: string) => writeFileAtomic(o.envPath, t, { mode: keep })
    try {
      await mkdir(dirname(target), { recursive: true })
      relocated = await relocate(src, target, o.renameFolder ?? rename)
      folderMoved = true
      done.push(relocated.how === 'renamed' ? `folder renamed: ${target}` : `folder copied (a different disk), checked, and the original removed: ${target}`)
      if (relocated.leftover) done.push(`WARNING: the copy is complete and in use, but the original ${src} could not be removed; delete it by hand`)
      await writeEnv(setLiveEnvLine(text, 'BOT_DIR', target))
      envWritten = true
      done.push('BOT_DIR updated')
      for (const f of (await o.serviceFiles?.()) ?? []) {
        const was = await readFile(f, 'utf8').catch(() => null)
        const next = was === null ? null : rewriteWorkingDir(was, src, target)
        if (was !== null && next !== null) {
          await writeFileAtomic(f, next, { mode: (await lstat(f)).mode & 0o7777 })
          undos.push(() => writeFileAtomic(f, was, { mode: keep }))
          done.push(`service file ${f}: WorkingDirectory now ${target}`)
        }
      }
      const newReal = await real(target)
      if (sessFrom) {
        const to = join(root, escapeCwd(newReal))
        if (existsSync(to)) done.push(`its sessions are in two places (${sessFrom} and ${to}); both left as they are`)
        else {
          await rename(sessFrom, to)
          undos.push(() => rename(to, sessFrom))
          done.push('Claude Code session history moved')
        }
      }
      if (o.harness === 'antigravity') {
        await (o.trustAgy ?? trustAgyWorkspace)(o.userHome, target)
        done.push('Antigravity: the new folder is trusted (the old entry stays)')
      } else if (keyedByRoot) {
        const newTrust = top && o.trustRepoRoot ? top : newReal
        done.push(o.harness === 'codex' ? await trustCodexFolder(o.userHome, oldKeys, newTrust) : await trustGrokFolder(o.userHome, oldKeys, newTrust))
        if (o.harness === 'grok') {
          const g = await moveGrokSessions(o.userHome, oldKeys, newReal)
          if (g) { undos.push(g.undo); done.push(g.line) }
        } else done.push("Codex's resume history stays under the old path")
      }
      const legacy = legacyBotsDirOf(o.brain)
      for (const e of await readdir(legacy).catch(() => [] as string[])) {
        const link = join(legacy, e)
        const to = (await kindOf(link))?.isSymbolicLink() ? await readlink(link).catch(() => null) : null
        if (to !== null && [src, oldReal].includes(resolve(legacy, to))) {
          await unlink(link)
          undos.push(() => symlink(to, link))
          done.push(`removed the old link ${link}`)
        }
      }
      if (top && ignoreLines.length) {
        const gi = join(top, '.gitignore')
        const was = await readFile(gi, 'utf8').catch(() => null)
        const have = new Set((was ?? '').split('\n'))
        const add = ignoreLines.filter(l => !have.has(l))
        if (o.gitignore && add.length) {
          await writeFileAtomic(gi, `${was ?? ''}${was && !was.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`)
          undos.push(async () => { if (was === null) await rm(gi, { force: true }); else await writeFileAtomic(gi, was) })
          done.push(`added to ${gi}: ${add.join(', ')}`)
        } else if (add.length) done.push(`not written (no --gitignore); add these to ${gi}:\n    ${add.join('\n    ')}`)
      }
    } catch (e) {
      const said = [...done]
      for (const u of undos.reverse()) await u().catch(x => said.push(`could not undo a step (${msg(x)})`))
      let back = !folderMoved
      if (folderMoved) {
        back = await rename(target, src).then(() => true, () => false)
        if (!back && relocated?.how === 'copied') {
          // The copy is the only whole one: copy it back, or leave it and point BOT_DIR at it.
          back = await (relocated.leftover
            ? rm(target, { recursive: true, force: true }).then(() => true, () => false)
            : cp(target, src, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true }).then(async () => { await rm(target, { recursive: true, force: true }); return true }, () => false))
        }
      }
      if (back && envWritten) await writeEnv(text).catch(x => said.push(`BOT_DIR could not be put back (${msg(x)}); set it to ${src}`))
      else if (!back) {
        if (!envWritten) await writeEnv(setLiveEnvLine(text, 'BOT_DIR', target)).catch(() => {})
        said.push(`could not move the folder back; its data is at ${target} and BOT_DIR points there`)
      }
      said.push(`not finished (${msg(e)}); ${back ? 'put back where it was' : 'see above'}`)
      if (running) said.push(...(await o.start().catch(x => [`it could not be started again (${msg(x)})`])))
      throw new MoveError(said.join('\n'))
    }
    out.push(...done)
    if (running) {
      try { out.push(...(await o.start())) } catch (e) {
        throw new MoveError([...out, `moved, but it did not start (${msg(e)}); start it with: seeyourai agent start ${o.name}`].join('\n'))
      }
    }
    return out
  })
}
