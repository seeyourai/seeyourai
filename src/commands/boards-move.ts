// `seeyourai boards move`: copy each bot's backlog/ folder into its space under the install's boards folder
// (lib/bot/board-spaces.ts), then check the copy. It never deletes or edits anything in the old folder;
// the only thing it adds there is MOVED.md. Safe to run again: a bot already moved is left alone.
//
// Order, per bot: plan (every file and its sha256) -> copy into a hidden folder beside the space -> read the
// copy back and compare the file count and every hash -> only then rename it into place and write MOVED.md.
// Any difference stops with the old folder as it was and nothing marked. A prefix another space or board
// already uses stops the whole move before anything is copied.

import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { BOARD_FOLDER, boardsRootOf, isBoardFolder } from '../lib/bot/board-spaces.ts'
import { boardTurn, prefixesIn, withUid } from '../lib/bot/board.ts'

export const MOVED_NOTE = 'MOVED.md'

export interface MoveDeps {
  home: string
  dryRun?: boolean
  bot?: string
  /** Copy one file; a test replaces it to damage the copy. */
  copyFile?: (from: string, to: string) => Promise<void>
  /** The brain root's environment (SEEYOURAI_BRAIN_ROOT); default process.env. */
  env?: Record<string, string | undefined>
}

export interface MoveResult { text: string; code: number }

async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = []
  for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walk(p, base)))
    else if (e.isFile()) out.push(relative(base, p))
  }
  return out
}

const sha = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')

/** Relative path -> sha256 for a folder, leaving out MOVED.md. */
async function hashes(dir: string): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (const f of await walk(dir)) if (f !== MOVED_NOTE) m.set(f, await sha(join(dir, f)))
  return m
}

/** Like hashes(), but a card's `uid:` line is left out: a moved board has had uids added, and is still the copy of the old one. */
async function hashesWithoutUid(dir: string): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (const f of await walk(dir)) {
    if (f === MOVED_NOTE) continue
    const text = await readFile(join(dir, f), 'utf8').catch(() => null)
    m.set(f, text !== null && f.endsWith('.md') ? createHash('sha256').update(text.replace(/^uid: .*\r?\n/m, '')).digest('hex') : await sha(join(dir, f)))
  }
  return m
}

/** Give every card in a verified copy a uid (the old folder is not touched). */
async function addUids(dir: string): Promise<number> {
  let n = 0
  for (const f of await walk(dir)) {
    if (!f.endsWith('.md') || !/^(tasks|completed|drafts|archive)[\\/]/.test(f)) continue
    const raw = await readFile(join(dir, f), 'utf8')
    const next = withUid(raw)
    if (next !== null) { await writeFile(join(dir, f), next); n++ }
  }
  return n
}

const same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)
const exists = (p: string) => stat(p).then(() => true, () => false)

export async function moveBoards(d: MoveDeps): Promise<MoveResult> {
  const root = boardsRootOf(d.home, d.env)
  const refs = (await botRefs({ seeyouraiHome: d.home, includeDeclared: true })).filter(r => !d.bot || r.name === d.bot)
  if (d.bot && !refs.length) return { text: `seeyourai boards move: unknown agent '${d.bot}'`, code: 1 }
  const copyFile = d.copyFile ?? ((from, to) => cp(from, to, { preserveTimestamps: true }))
  const lines: string[] = [`boards folder: ${root}${d.dryRun ? '  (dry run: nothing is written)' : ''}`]

  // Plan.
  interface Item { name: string; src: string; dest: string; files: Map<string, string>; prefix: string; state: 'move' | 'done' | 'conflict' }
  const items: Item[] = []
  for (const r of refs) {
    const src = join(r.dir, BOARD_FOLDER)
    if (!(await exists(src))) { lines.push(`${r.name}: no board folder, nothing to move`); continue }
    const dest = join(root, r.name)
    const files = await hashes(src)
    const prefix = prefixesIn(src)[0] ?? 'task'
    let state: Item['state'] = 'move'
    if (await exists(join(src, MOVED_NOTE))) state = 'done'
    else if (await exists(dest)) state = same(await hashesWithoutUid(src), await hashesWithoutUid(dest)) ? 'done' : 'conflict'
    items.push({ name: r.name, src, dest, files, prefix, state })
  }

  // A prefix two boards would share stops everything before any copy.
  const taken = new Map<string, string>()
  for (const s of await readdir(root).catch(() => [] as string[])) {
    if (isBoardFolder(join(root, s))) for (const p of prefixesIn(join(root, s))) taken.set(p, s)
  }
  const clashes: string[] = []
  for (const i of items.filter(x => x.state === 'move')) {
    const other = taken.get(i.prefix)
    if (other && other !== i.name) clashes.push(`${i.name} uses prefix ${i.prefix.toUpperCase()}, already used by the board "${other}"`)
    else taken.set(i.prefix, i.name)
  }
  // Two bots not yet moved with the same prefix.
  const seen = new Map<string, string>()
  for (const i of items.filter(x => x.state === 'move')) {
    const first = seen.get(i.prefix)
    if (first) clashes.push(`${i.name} and ${first} both use prefix ${i.prefix.toUpperCase()}`)
    else seen.set(i.prefix, i.name)
  }
  if (clashes.length) {
    return { text: [...lines, ...clashes.map(c => `  ${c}`), 'Nothing was moved. Give one of them another prefix first: seeyourai board prefix NEW --bot <name>, then run this again.'].join('\n'), code: 1 }
  }

  let failed = false
  for (const i of items) {
    const n = i.files.size
    if (i.state === 'done') { lines.push(`${i.name}: already moved (${n} files)`); continue }
    if (i.state === 'conflict') { lines.push(`${i.name}: ${i.dest} already exists and differs from backlog/; left alone. Check it, then move or remove it yourself.`); failed = true; continue }
    if (d.dryRun) { lines.push(`${i.name}: would copy ${n} files from backlog/ to ${i.dest} (prefix ${i.prefix.toUpperCase()})`); continue }
    const tmp = join(root, `.moving-${i.name}`)
    try {
      // Copied while no change is being written to it, and only as it was looked at: a card added since is not left behind.
      await boardTurn(i.src, async () => {
        if (!same(i.files, await hashes(i.src))) throw new Error('the board changed while it was being looked at; run this again')
        await rm(tmp, { recursive: true, force: true }) // our own leftover of a stopped run
        await mkdir(tmp, { recursive: true })
        for (const f of i.files.keys()) {
          await mkdir(join(tmp, f, '..'), { recursive: true })
          await copyFile(join(i.src, f), join(tmp, f))
        }
        const copy = await hashes(tmp)
        if (!same(i.files, copy)) {
          const bad = [...i.files].filter(([k, v]) => copy.get(k) !== v).map(([k]) => k)
          throw new Error(`the copy does not match (${copy.size} of ${n} files; differs: ${bad.slice(0, 5).join(', ') || 'a file count'})`)
        }
        const ids = await addUids(tmp) // after the check: the copy was exact, the cards now also carry a permanent uid
        await rename(tmp, i.dest)
        await writeFile(join(i.src, MOVED_NOTE), `# Moved\n\nThis folder is no longer read: the board now lives at ${i.dest}.\n\nThis board was copied to ${i.dest} (${n} files, every file checked by sha256).\nThat copy is the one in use now. Nothing here was changed or deleted; you can delete this folder when you are happy.\n`)
        lines.push(`${i.name}: copied ${n} files to ${i.dest}, all checked (${ids} cards got a permanent uid)`)
      }, { board: () => i.src })
    } catch (e) {
      await rm(tmp, { recursive: true, force: true })
      lines.push(`${i.name}: NOT moved: ${e instanceof Error ? e.message : String(e)}. backlog/ is untouched.`)
      failed = true
    }
  }
  if (!items.length) lines.push('no agent has a board folder')
  return { text: lines.join('\n'), code: failed ? 1 : 0 }
}
