// An agent's instructions as a tool that does not follow `@file` imports can read them.
//
// CLAUDE.md pulls memory in with import lines (`@memory/MEMORY.md`). Antigravity, Grok Build and
// Codex read AGENTS.md and do not follow those, so an agent switched to them would run without
// its memory index. At each launch of such an agent we write a copy of its instructions with
// every import line replaced by the file's text. The agent's own CLAUDE.md is never touched.
//
// Where the copy goes (all generated, all git-ignored in the agent's folder):
//   - Codex: AGENTS.override.md. Codex reads it instead of AGENTS.md in the same folder, so
//     nothing of the agent's is replaced.
//   - Antigravity: no override exists, so AGENTS.md itself, but only when it is absent
//     or our own link to CLAUDE.md (what provisionAgyLinks makes), or already our generated file
//     (it starts with GENERATED_HEADER). A hand-written AGENTS.md is never replaced.
//   - Grok: also AGENTS.md, but with ONLY the imported files' text. Grok always reads CLAUDE.md
//     as well (no setting turns that off: its Claude cells do not cover a top-level CLAUDE.md, and a
//     folder with both files loads both), so a full copy would put the instructions in twice.

import { lstat, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { commitScoped } from '../../lib/core/git.ts'
import { tryWithRepoLock } from '../../lib/core/repo-lock.ts'
import { hasRulesBlock, withRulesBlock, type RulesBlocks } from '../../lib/bot/managed-rules.ts'
import { GENERATED_HEADER } from '../../lib/core/agent-files.ts'

/** Claude Code stops following imports this deep. */
export const MAX_IMPORT_DEPTH = 5
const MAX_FILE_BYTES = 512 * 1024

/** The `@file` line Claude Code follows: a line that starts with @ (the same test the settings page uses). */
const IMPORT_RE = /^@(\S+)/

/**
 * The code fence that is open after `line`, given the one open before it (null: none). A fence is closed only by the
 * same mark, at least as long, alone on its line: a shorter one inside a longer one is text.
 */
export function fenceAfter(open: string | null, line: string): string | null {
  const m = /^(`{3,}|~{3,})(.*)$/.exec(line.trim())
  if (!m) return open
  const mark = m[1]!
  if (!open) return mark[0] === '`' && m[2]!.includes('`') ? null : mark
  return mark[0] === open[0] && mark.length >= open.length && !m[2]!.trim() ? null : open
}

/**
 * `file`'s text with each import line replaced by that file's text, itself expanded.
 * Paths are relative to the file that holds the import; `~` and absolute paths are not followed
 * (an agent's instructions do not reach outside its brain). A missing, unreadable or too large
 * file becomes a one-line note; a file already being expanded (a cycle) or past the depth cap
 * likewise. Lines inside code fences are left alone. `root` is how paths are shown in the markers.
 * `skip`: files whose import line is dropped without a word (the caller gives their text itself).
 */
export async function expandImports(file: string, root: string = dirname(file), chain: string[] = [], onlyImports = false, skip: readonly string[] = []): Promise<string> {
  const text = await readFile(file, 'utf8')
  const here = [...chain, file]
  const out: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    const was = fence
    fence = fenceAfter(fence, line)
    const m = fence || was ? null : IMPORT_RE.exec(trimmed)
    if (!m) { if (!(onlyImports && chain.length === 0)) out.push(line); continue }
    const target = m[1]!
    const shown = relative(root, resolve(dirname(file), target)).replaceAll('\\', '/')
    if (target.startsWith('/') || target.startsWith('~')) { out.push(`<!-- seeyourai: ${target} skipped (not a path inside the agent's brain) -->`); continue }
    const abs = resolve(dirname(file), target)
    if (skip.includes(abs)) continue
    if (here.includes(abs)) { out.push(`<!-- seeyourai: ${shown} skipped (it imports itself) -->`); continue }
    if (here.length > MAX_IMPORT_DEPTH) { out.push(`<!-- seeyourai: ${shown} skipped (imports go ${MAX_IMPORT_DEPTH} deep at most) -->`); continue }
    const size = (await stat(abs).catch(() => null))?.size
    if (size === undefined) { out.push(`<!-- seeyourai: ${shown} skipped (file not found) -->`); continue }
    if (size > MAX_FILE_BYTES) { out.push(`<!-- seeyourai: ${shown} skipped (too large) -->`); continue }
    let body: string
    try { body = await expandImports(abs, root, here, false, skip) } catch { out.push(`<!-- seeyourai: ${shown} skipped (could not be read) -->`); continue }
    out.push(`<!-- seeyourai: begin ${shown} (imported by ${relative(root, file).replaceAll('\\', '/')}) -->`, body.replace(/\n+$/, ''), `<!-- seeyourai: end ${shown} -->`)
  }
  return out.join('\n')
}

/**
 * The agent's instructions with imports filled in, then the managed rules block (`rules`, see
 * lib/bot/managed-rules.ts) when there is one. Null when there is nothing to write: no rules, and either no CLAUDE.md
 * (an AGENTS.md alone is the agent's own and is read as is) or no import lines in it (the AGENTS.md link already says it all).
 */
export async function assembleInstructions(botDir: string, onlyImports = false, rules = ''): Promise<string | null> {
  const source = join(botDir, 'CLAUDE.md')
  const has = !!(await lstat(source).catch(() => null))
  if (!has && !rules) return null
  let body = ''
  if (has) {
    body = await expandImports(source, botDir, [], onlyImports)
    const plain = body === (await readFile(source, 'utf8')) || (onlyImports && body.trim() === '')
    if (!rules && plain) return null
  }
  const parts = [body.replace(/\n+$/, ''), rules.replace(/\n+$/, '')].filter(p => p.trim() !== '')
  return `${GENERATED_HEADER}\n\n${parts.join('\n\n')}\n`
}

/** Make sure `name` is ignored by git in the agent's folder (a line in its .gitignore, made if need be). Returns whether it was added. */
export async function ensureIgnored(botDir: string, name: string): Promise<boolean> {
  const path = join(botDir, '.gitignore')
  const text = await readFile(path, 'utf8').catch(() => '')
  if (text.split('\n').some(l => l.trim() === name || l.trim() === `/${name}`)) return false
  await writeFile(path, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${name}\n`)
  return true
}

async function gitOut(cwd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  try {
    const p = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
    const out = await new Response(p.stdout).text()
    return { ok: (await p.exited) === 0, out }
  } catch { return { ok: false, out: '' } }
}

/** Generated files (marker on top) that git still tracks in the agent's folder: a brain that committed one before it was ignored keeps tracking it, and it changes at every launch. */
export async function trackedGenerated(botDir: string): Promise<string[]> {
  const found: string[] = []
  for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
    const info = await lstat(join(botDir, name)).catch(() => null)
    if (!info || info.isSymbolicLink()) continue
    if (!(await readFile(join(botDir, name), 'utf8').catch(() => '')).startsWith(GENERATED_HEADER)) continue
    if ((await gitOut(botDir, ['ls-files', '--error-unmatch', '--', name])).ok) found.push(name)
  }
  return found
}

/**
 * Stop git tracking generated files (the file on disk stays) and COMMIT that removal, limited to those paths, under the
 * repo lock every sync takes. Only staging it is not enough: agents in one repository share an index, and another
 * agent's sync resets or rebases and brings the entry back. Nothing else staged or changed is swept into the commit
 * (commitScoped), and nothing happens in the middle of a merge or rebase, or while another agent
 * holds the lock for over 10 seconds (the next launch tries again). Push is left to the
 * next sync. Idempotent; a hand-written file has no marker and is never touched. Returns what was untracked and committed.
 */
export async function untrackGenerated(botDir: string, log: (line: string) => void | Promise<void>, o: { lockWaitSec?: number } = {}): Promise<string[]> {
  const done: string[] = []
  const names = await trackedGenerated(botDir)
  if (!names.length) return done
  await tryWithRepoLock(botDir, async () => {
    for (const name of names) {
      if (!(await gitOut(botDir, ['rm', '--cached', '-q', '--', name])).ok) continue
      if (!(await commitScoped(botDir, `Stop tracking ${name}: generated at each launch and git-ignored`, [name]))) {
        // Not committed (a rebase or merge is on, or git refused): put the entry back as it was, so nothing is left half done.
        await gitOut(botDir, ['reset', '-q', '--', name])
        continue
      }
      await ensureIgnored(botDir, name)
      await log(`stopped git tracking ${name} (generated at each launch; the file is kept and ignored)`)
      done.push(name)
    }
  }, { waitSec: o.lockWaitSec ?? 10 })
  return done
}

/** 'agents-imports-only': AGENTS.md holding just the imported text, for a tool that reads CLAUDE.md itself (Grok). */
export type InstructionsTarget = 'agents-override' | 'agents' | 'agents-imports-only'

/** Set (or take out, when `block` is '') the managed rules block in a file that is not ours; true when it changed. */
async function applyRulesBlock(path: string, block: string): Promise<boolean> {
  const before = await readFile(path, 'utf8').catch(() => null)
  if (before === null || (!block && !hasRulesBlock(before))) return false
  const next = withRulesBlock(before, block)
  if (next === before) return false
  await writeFile(path, next)
  return true
}

/** For a Claude Code agent (it reads .claude/rules itself): take the managed rules block out of AGENTS.md / AGENTS.override.md left by another tool, so nothing loads twice. */
export async function removeRulesBlocks(botDir: string, log: (line: string) => void | Promise<void>): Promise<void> {
  for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
    const path = join(botDir, name)
    if ((await lstat(path).catch(() => null))?.isFile() && await applyRulesBlock(path, '')) await log(`took the managed rules block out of ${name} (Claude Code reads .claude/rules)`)
  }
}

/**
 * Write the assembled instructions where the tool reads them; returns what was written (relative to
 * the folder) or null when nothing was (no CLAUDE.md, a hand-written AGENTS.md, or no change).
 * `blocks` is the managed rules block (lib/bot/managed-rules.ts harnessRulesBlocks) in its two forms: `generated` goes
 * after the instructions in the generated file; `own`, without the owner's facts, goes into a hand-written AGENTS.md
 * between markers, and nothing else of it is touched. `log` is told what happened, in a line.
 */
export async function provisionAssembledInstructions(botDir: string, target: InstructionsTarget, log: (line: string) => void | Promise<void>, blocks: RulesBlocks = { generated: '', own: '' }): Promise<string | null> {
  const rules = blocks.generated
  const wantsImports = (await assembleInstructions(botDir, target === 'agents-imports-only')) !== null
  // Codex reads AGENTS.override.md INSTEAD of AGENTS.md, so an override only for imports to fill in; rules alone go in AGENTS.md.
  if (target === 'agents-override' && !wantsImports) {
    const o = join(botDir, 'AGENTS.override.md')
    if ((await readFile(o, 'utf8').catch(() => '')).startsWith(GENERATED_HEADER)) await rm(o).catch(() => {})
    else await applyRulesBlock(o, '')
    target = 'agents'
  }
  const importsOnly = target === 'agents-imports-only'
  const name = target === 'agents-override' ? 'AGENTS.override.md' : 'AGENTS.md'
  const path = join(botDir, name)
  const text = await assembleInstructions(botDir, importsOnly, rules)
  if (text === null) {
    // Nothing to fill in. Our own link AGENTS.md -> CLAUDE.md would show the tool the same file twice: drop it.
    if (importsOnly && (await lstat(path).catch(() => null))?.isSymbolicLink() && (await readlink(path).catch(() => '')) === 'CLAUDE.md') {
      await rm(path)
      await log(`removed the AGENTS.md link to CLAUDE.md (this tool reads CLAUDE.md itself, so it would see the same instructions twice)`)
    } else if (!(await lstat(path).catch(() => null))?.isSymbolicLink() && await applyRulesBlock(path, '')) {
      await log(`took the managed rules block out of ${name}`)
    }
    return null
  }
  const info = await lstat(path).catch(() => null)
  if (target !== 'agents-override' && info) {
    const ours = info.isSymbolicLink()
      ? (await readlink(path).catch(() => '')) === 'CLAUDE.md'
      : (await readFile(path, 'utf8').catch(() => '')).startsWith(GENERATED_HEADER)
    if (!ours) {
      if (wantsImports) await log(`AGENTS.md is the agent's own, so its CLAUDE.md @imports are not filled in for this tool`)
      if (!(await applyRulesBlock(path, blocks.own))) return null
      await log(`${blocks.own ? 'wrote' : 'took out'} the managed rules block in the agent's own AGENTS.md (only between its markers)`)
      return name
    }
    if (info.isSymbolicLink()) await rm(path)
  }
  if (!info?.isSymbolicLink() && (await readFile(path, 'utf8').catch(() => null)) === text) {
    await ensureIgnored(botDir, name)
    await untrackGenerated(botDir, log)
    return null
  }
  await writeFile(path, text)
  await ensureIgnored(botDir, name)
  await untrackGenerated(botDir, log)
  await log(`wrote ${name} from CLAUDE.md with its @imports filled in${rules ? ' and the managed rules' : ''} (generated, git-ignored; edit CLAUDE.md)`)
  return name
}
