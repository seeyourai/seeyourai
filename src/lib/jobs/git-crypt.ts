// Files an owner keeps encrypted in git with git-crypt.
//
// On disk such a file is plain (git-crypt decrypts it on checkout); in git it is stored encrypted. Git says which files
// those are: `git check-attr filter` answers `git-crypt` (or `git-crypt-<key>`). Two places use that here:
//   - a job package never carries such a file to another computer (lib/jobs/agent-package.ts)
//   - brain-check does not call such a file working data, and names one git holds unencrypted (lib/bot/portable-checks.ts)
// git is run with the same safe flags as for a job's checkout (job-bundle.ts): no hooks, no global or system config, no
// prompts, never looking above the work tree it is asked in. The owner's own attributes file is still honoured: its path
// is read with `git config --get` (which runs nothing) and handed to check-attr. git-crypt itself is never run, and need
// not be installed. encryptedPaths is the one question everything asks: the package, the state note, cards, brain-check.

import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { safeEnv, safeGitArgs } from './job-bundle.ts'

/** The first bytes of every blob git-crypt stores: NUL "GITCRYPT" NUL. */
export const GIT_CRYPT_HEADER = Buffer.from([0x00, 0x47, 0x49, 0x54, 0x43, 0x52, 0x59, 0x50, 0x54, 0x00])
/** The words a package's warning and the instructions error use. */
export const ENCRYPTED_WHY = "encrypted in this agent's git (git-crypt)"
/** The most encrypted blobs brain-check looks at. */
export const MAX_CRYPT_BLOBS = 300
const GIT_TIMEOUT_MS = 30_000

export const isGitCryptFilter = (v: string): boolean => v === 'git-crypt' || v.startsWith('git-crypt-')

export interface WorkTree { top: string; dotGit: string; isDir: boolean }

/** Every work tree `dir` is in, nearest first: each folder at or above it holding a .git (folder or file), found on disk without running git. */
export async function workTreesOf(dir: string): Promise<WorkTree[]> {
  const out: WorkTree[] = []
  let d = resolve(dir)
  for (;;) {
    const st = await lstat(join(d, '.git')).catch(() => null)
    if (st) out.push({ top: d, dotGit: join(d, '.git'), isDir: st.isDirectory() })
    const up = dirname(d)
    if (up === d) return out
    d = up
  }
}

/** The nearest work tree `dir` is in, or null. */
export async function workTreeOf(dir: string): Promise<WorkTree | null> {
  return (await workTreesOf(dir))[0] ?? null
}

/** git in `top` with the safe flags, never looking above it; stdout as bytes. A git that cannot start is code 127. */
async function runGit(top: string, args: string[], o: { cwd?: string; stdin?: string } = {}): Promise<{ code: number; out: Buffer }> {
  try {
    const env = { ...safeEnv(), GIT_CEILING_DIRECTORIES: dirname(top) }
    const p = Bun.spawn(['git', ...safeGitArgs({ fileOk: false }), ...args], { cwd: o.cwd ?? top, env, stdin: o.stdin === undefined ? 'ignore' : new Blob([o.stdin]), stdout: 'pipe', stderr: 'ignore', timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' })
    const [out, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), p.exited])
    return { code, out: Buffer.from(out) }
  } catch { return { code: 127, out: Buffer.alloc(0) } }
}

/**
 * The owner's own attributes file (core.attributesFile in their global or system git config, else git's default
 * $XDG_CONFIG_HOME/git/attributes or ~/.config/git/attributes), when it is there; null when there is none.
 * Read with `git config --get` only, from `/` (no repository's config), with the owner's HOME: that command reads
 * config files and runs nothing (no hooks, no prompts, no fsmonitor, no filter). check-attr itself is then given the
 * path with -c and still runs with the safe environment.
 */
export async function ownerAttributesFile(): Promise<string | null> {
  const env: Record<string, string | undefined> = { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CEILING_DIRECTORIES: '/' }
  for (const k of ['XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM']) if (process.env[k] !== undefined) env[k] = process.env[k]
  // Asked once a minute at most for the same environment: a package build asks many times, and the answer rarely changes.
  const key = JSON.stringify(env)
  const hit = ownerCache.get(key)
  if (hit && Date.now() - hit.at < OWNER_TTL_MS) return hit.file
  const file = await ownerFileNow(env)
  ownerCache.clear()
  ownerCache.set(key, { at: Date.now(), file })
  return file
}
const OWNER_TTL_MS = 60_000
const ownerCache = new Map<string, { at: number; file: string | null }>()

async function ownerFileNow(env: Record<string, string | undefined>): Promise<string | null> {
  let configured = ''
  try {
    const p = Bun.spawn(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', 'config', '--includes', '--type=path', '--get', 'core.attributesFile'], { cwd: '/', env, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' })
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited])
    if (code === 0) configured = out.trim()
  } catch { /* no git: git's default place below */ }
  const home = process.env.HOME
  const xdg = process.env.XDG_CONFIG_HOME
  const file = configured || (xdg ? join(xdg, 'git', 'attributes') : home ? join(home, '.config', 'git', 'attributes') : '')
  if (!file || !isAbsolute(file)) return null
  const st = await stat(file).catch(() => null)
  return st?.isFile() && st.size > 0 ? file : null
}

/**
 * `git check-attr -z --stdin filter` for `rels` (relative to `cwd`), in ONE call: the ones git-crypt keeps, or null when
 * git cannot answer. Each path is asked as given and in its NFC form (a disk may hold either); either one is a hit. The
 * answer must be exactly one `<path> NUL filter NUL <value> NUL` record per path asked, in order: anything else (git
 * failed, stopped early, or answered for something else) is "git could not answer", never "nothing encrypted".
 * `attributesFile` (the owner's, ownerAttributesFile) is honoured with -c core.attributesFile, which replaces one the
 * repository's own config names: encryptedPaths asks with it and without it.
 */
async function cryptFilterOf(top: string, cwd: string, rels: readonly string[], attributesFile: string | null): Promise<Set<string> | null> {
  const unique = [...new Set(rels)]
  if (!unique.length) return new Set()
  const asked: { q: string; rel: string }[] = []
  for (const rel of unique) {
    asked.push({ q: rel, rel })
    const nfc = rel.normalize('NFC')
    if (nfc !== rel) asked.push({ q: nfc, rel })
  }
  if (asked.some(a => a.q.includes('\0'))) return null
  const r = await runGit(top, [...(attributesFile ? ['-c', `core.attributesFile=${attributesFile}`] : []), 'check-attr', '-z', '--stdin', 'filter'], { cwd, stdin: `${asked.map(a => a.q).join('\0')}\0` })
  if (r.code !== 0) return null
  const f = r.out.toString('utf8').split('\0')
  if (f.length !== asked.length * 3 + 1 || f[f.length - 1] !== '') return null
  const out = new Set<string>()
  for (let i = 0; i < asked.length; i++) {
    const [path, attr, value] = [f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!]
    if (attr !== 'filter' || path.normalize('NFC') !== asked[i]!.q.normalize('NFC')) return null
    if (isGitCryptFilter(value)) out.add(asked[i]!.rel)
  }
  return out
}

/** The git folder a work tree uses, and its common folder (a linked worktree's shared one), read from disk. */
async function gitDirsOf(wt: WorkTree): Promise<string[]> {
  let gitdir = wt.dotGit
  if (!wt.isDir) {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(wt.dotGit, 'utf8').catch(() => ''))
    if (!m) return []
    gitdir = resolve(wt.top, m[1]!)
  }
  const common = (await readFile(join(gitdir, 'commondir'), 'utf8').catch(() => '')).trim()
  return common ? [gitdir, resolve(gitdir, common)] : [gitdir]
}

/**
 * When git cannot answer anywhere: does any attributes file that could apply to `abs` mention git-crypt? Every
 * .gitattributes from its folder up to the filesystem root, the info/attributes of every work tree above it (a linked
 * worktree's common folder too) and the owner's attributes file.
 */
async function attributesMentionCrypt(abs: string, trees: readonly WorkTree[], owner: string | null, cache: Map<string, boolean>): Promise<boolean> {
  const files: string[] = owner ? [owner] : []
  for (const wt of trees) for (const g of await gitDirsOf(wt)) files.push(join(g, 'info', 'attributes'))
  for (let d = dirname(abs); ; d = dirname(d)) {
    files.push(join(d, '.gitattributes'))
    if (dirname(d) === d) break
  }
  for (const f of files) {
    let hit = cache.get(f)
    if (hit === undefined) { hit = /git-crypt/.test(await readFile(f, 'utf8').catch(() => '')); cache.set(f, hit) }
    if (hit) return true
  }
  return false
}

/**
 * Which of `paths` (absolute: the real paths, as the disk spells them) git-crypt keeps encrypted in their repository. One
 * `git check-attr` per work tree for all of its paths, never one per file (two when the owner has an attributes file). A path
 * in no repository is never one. Every work tree around a file is asked, and one that keeps it encrypted is enough: a
 * repository made inside another does not hide what the outer one says. When none answers (a broken .git, no git), a path counts as encrypted if any attributes file that could apply names
 * git-crypt. The one helper everything asks (the package, the state note, cards, brain-check).
 */
export async function encryptedPaths(paths: readonly string[]): Promise<Set<string>> {
  const byTop = new Map<string, { trees: WorkTree[]; paths: string[] }>()
  const treesOf = new Map<string, WorkTree[]>()
  for (const p of new Set(paths)) {
    if (!isAbsolute(p)) continue
    const dir = dirname(p)
    if (!treesOf.has(dir)) treesOf.set(dir, await workTreesOf(dir))
    const trees = treesOf.get(dir)!
    if (!trees.length) continue
    const g = byTop.get(trees[0]!.top) ?? { trees, paths: [] }
    g.paths.push(p)
    byTop.set(trees[0]!.top, g)
  }
  const out = new Set<string>()
  if (!byTop.size) return out
  const owner = await ownerAttributesFile()
  for (const g of byTop.values()) {
    let answered = false
    for (const wt of g.trees) {
      const rels = g.paths.map(p => relative(wt.top, p))
      // With the owner's attributes file and without it: -c replaces a core.attributesFile the repository sets itself.
      for (const file of owner ? [owner, null] : [null]) {
        const hits = await cryptFilterOf(wt.top, wt.top, rels, file)
        if (!hits) continue
        answered = true
        for (const p of g.paths) if (hits.has(relative(wt.top, p))) out.add(p)
      }
    }
    if (answered) continue
    const cache = new Map<string, boolean>()
    for (const p of g.paths) if (await attributesMentionCrypt(p, g.trees, owner, cache)) out.add(p)
  }
  return out
}

/** Which of `rels` (relative to `dir`) git-crypt keeps, by encryptedPaths; empty when `dir` is in no repository. */
export async function cryptFilteredIn(dir: string, rels: readonly string[]): Promise<Set<string>> {
  if (!rels.length) return new Set()
  const base = await realpath(dir).catch(() => resolve(dir))
  const hits = await encryptedPaths(rels.map(r => join(base, r)))
  return new Set(rels.filter(r => hits.has(join(base, r))))
}

/** The first bytes (up to `n`) of each blob, streamed from one `git cat-file --batch`; the rest of each blob is read past, never kept. */
async function blobHeads(top: string, cwd: string, shas: readonly string[], n: number): Promise<Map<string, { size: number; head: Buffer }> | null> {
  const out = new Map<string, { size: number; head: Buffer }>()
  if (!shas.length) return out
  let p
  try {
    const env = { ...safeEnv(), GIT_CEILING_DIRECTORIES: dirname(top) }
    p = Bun.spawn(['git', ...safeGitArgs({ fileOk: false }), 'cat-file', '--batch'], { cwd, env, stdin: new Blob([`${shas.join('\n')}\n`]), stdout: 'pipe', stderr: 'ignore', timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' })
  } catch { return null }
  let buf = Buffer.alloc(0)
  let cur: { sha: string; size: number; parts: Buffer[]; got: number; left: number } | null = null
  for await (const chunk of p.stdout as unknown as AsyncIterable<Uint8Array>) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk)
    for (;;) {
      if (!cur) {
        const nl = buf.indexOf(0x0a)
        if (nl < 0) break
        const [sha, type, size] = buf.subarray(0, nl).toString('utf8').split(' ')
        buf = buf.subarray(nl + 1)
        if (type === 'missing' || !sha || size === undefined) continue
        cur = { sha, size: Number(size), parts: [], got: 0, left: Number(size) + 1 }
        continue
      }
      if (!buf.length) break
      const take = Math.min(cur.left, buf.length)
      const want = Math.min(n - cur.got, take, cur.size - cur.got)
      if (want > 0) { cur.parts.push(Buffer.from(buf.subarray(0, want))); cur.got += want }
      cur.left -= take
      buf = buf.subarray(take)
      if (cur.left === 0) { out.set(cur.sha, { size: cur.size, head: Buffer.concat(cur.parts) }); cur = null }
    }
  }
  return (await p.exited) === 0 ? out : null
}

/**
 * Files under `dir` that git tracks with a git-crypt filter but stores UNENCRYPTED (the blob in the index does not begin
 * with GIT_CRYPT_HEADER), as paths relative to `dir`. Looks at MAX_CRYPT_BLOBS of them at most, and reads only the first
 * bytes of each. Empty files are left alone. `unchecked` is how many more were not looked at; `failed` says git could not
 * answer (the check did not run, which is not the same as "all fine").
 */
export async function plainCryptBlobs(dir: string, max = MAX_CRYPT_BLOBS): Promise<{ plain: string[]; unchecked: number; failed?: true }> {
  const base = await realpath(dir).catch(() => resolve(dir))
  const wt = await workTreeOf(base)
  if (!wt) return { plain: [], unchecked: 0 }
  const failed = { plain: [], unchecked: 0, failed: true as const }
  const ls = await runGit(wt.top, ['ls-files', '-z', '-s', '--', '.'], { cwd: base })
  if (ls.code !== 0) return failed
  const shaOf = new Map<string, string>()
  for (const rec of ls.out.toString('utf8').split('\0')) {
    const m = /^(\d{6}) ([0-9a-f]{40,64}) 0\t(.+)$/s.exec(rec)
    if (m && m[1] !== '120000' && m[1] !== '160000') shaOf.set(m[3]!, m[2]!)
  }
  if (!shaOf.size) return { plain: [], unchecked: 0 }
  const hits = await cryptFilterOf(wt.top, base, [...shaOf.keys()], await ownerAttributesFile())
  if (!hits) return failed
  const crypt = [...hits].sort()
  const look = crypt.slice(0, max)
  const heads = await blobHeads(wt.top, base, [...new Set(look.map(r => shaOf.get(r)!))], GIT_CRYPT_HEADER.length)
  if (!heads) return failed
  // A blob git could not give (missing from this clone) was not checked.
  const missing = look.filter(r => !heads.has(shaOf.get(r)!)).length
  const plain = look.filter(r => {
    const h = heads.get(shaOf.get(r)!)
    return h !== undefined && h.size > 0 && !h.head.equals(GIT_CRYPT_HEADER)
  })
  return { plain, unchecked: crypt.length - look.length + missing }
}
