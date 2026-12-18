// `agent brain-check`, the package checks: what the agent's own files cost when it goes to a worker. They read the
// SAME package the Package tab shows (`buildAgentPackage` then `packageView`), so there is one packer and one list of
// warnings; each warning becomes a check with a plain fix in the agent's own files. The package itself is never edited.

import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { gatherRecentMessages, messagesLine } from '../../commands/recent-messages.ts'
import { buildAgentPackage, PACKAGE_LIMITS, packageView, SKILL_DATA_LIMITS } from '../jobs/agent-package.ts'
import type { PackageView } from '../jobs/package-view-types.ts'
import type { Finding } from './skill-checks.ts'

/** Warn when the package is this much of the size limit. */
const NEAR_LIMIT = 0.8

const pkg = (where: string, text: string, fix: string): Finding => ({ check: 'package', where, text, fix, link: 'package' })
const skillFile = (name: string): string => `.claude/skills/${name}/SKILL.md`

/** The checks for one warning line of the packer (null: it is not the agent's to fix). */
function fromWarning(w: string): Finding[] | null {
  if (w.startsWith('WARNING:') && /memory notes?/.test(w)) return [pkg('memory/MEMORY.md', w.replace(/^WARNING: /, ''), 'Link every note from memory/MEMORY.md or from an index-<topic>.md that MEMORY.md links; a worker only gets the notes the indexes reach.')]
  const key = /^skills\/([^/]+)\/([^:]+): (.*)$/.exec(w)
  if (key) {
    const [, name, file, what] = key as unknown as [string, string, string, string]
    const where = `.claude/skills/${name}/${file}`
    const out: Finding[] = []
    // Every front matter key the package drops, listed in ONE check for the skill.
    const keys: string[] = []
    for (const item of what.split('; ')) {
      const k = /^front matter key '([^']*)' removed(?:: (.*))?$/.exec(item)
      if (k) { keys.push(k[1]!); continue }
      if (/^inline shell/.test(item)) out.push(pkg(where, `${item} when this skill goes to a worker, because a worker never runs it.`, `Write the command as a plain step in ${where} instead of inline shell.`))
      else out.push(pkg(where, `${item} when this skill goes to a worker.`, `Check ${where}.`))
    }
    if (keys.length) {
      const list = keys.map(k => `'${k}'`).join(', ')
      const why = [
        keys.some(k => k !== 'metadata') ? `A worker keeps only name, description, metadata and the other descriptive keys; the rest change how the skill runs.${keys.includes('hooks') ? ' Workers never run hooks.' : ''}` : '',
        keys.includes('metadata') ? `Its metadata is not plain data (a map of text, numbers and lists, ${SKILL_DATA_LIMITS.depth} levels deep and ${SKILL_DATA_LIMITS.bytes / 1024} KB at most).` : '',
      ].filter(Boolean).join(' ')
      out.unshift(pkg(where, `the worker package drops ${keys.length === 1 ? 'the front matter key' : 'these front matter keys'} ${list} from this skill. ${why}`, `Nothing breaks, but do not rely on ${list} for work a worker does: say what is needed in the text of ${where}${keys.includes('hooks') ? ' (move what a hook does into the skill\'s steps)' : ''}, or ignore this.`))
    }
    return out
  }
  const stray = /^skills\/([^/\s]+) is not where skills are loaded from/.exec(w)
  if (stray) return [pkg(`skills/${stray[1]}`, `skills/${stray[1]} is not where skills are loaded from, so it is not sent to a worker (and no agent loads it).`, `Move it to .claude/skills/${stray[1]}.`)]
  const big = /^skills\/(.+) was left out: (.*)$/.exec(w)
  if (big) return [pkg(`.claude/skills/${big[1]}`, `this file was left out of the worker package: ${big[2]}.`, 'Make the file smaller, or move what it holds out of the skill folder.')]
  const note = /^memory note '([^']+)' was cut: (.*)$/.exec(w)
  if (note) return [pkg(`memory/${note[1]}.md`, `this memory note is cut to fit the worker package: ${note[2]}.`, 'Split it into smaller notes (one fact each) and link them from memory/MEMORY.md.')]
  const left = /^memory note '([^']+)' was left out: (.*)$/.exec(w)
  if (left) return [pkg(`memory/${left[1]}.md`, `this memory note is left out of the worker package: ${left[2]}.`, 'Rename the note so it does not start with shared-.')]
  if (/^the MCP list was skipped: /.test(w)) return [pkg('.mcp.json', `the MCP server list is left out of the worker package: ${w.replace(/^the MCP list was skipped: /, '')}.`, 'Fix .mcp.json (a "mcpServers" map, no secret values written into it; use environment variables).')]
  if (/^\d+ lines? of the shared index left out/.test(w)) return null   // by design: private and handoff notes stay home
  return [pkg('.', `the worker package has a warning: ${w}.`, 'Open the Package tab for the details.')]
}

/** Findings from a package view: the skills left out, the warnings, and how full the package is. */
export function packageFindings(view: PackageView): Finding[] {
  const out: Finding[] = []
  for (const s of view.leftOut) {
    const parse = /front matter|not a set of keys|not a plain value/.test(s.why)
    out.push(pkg(skillFile(s.name), `skill '${s.name}' was left out of the worker package: ${s.why}.`, parse
      ? `Fix the front matter at the top of ${skillFile(s.name)}: plain "key: value" lines between two --- lines, with name and description as plain text.`
      : `Fix what is named above in .claude/skills/${s.name}/.`))
  }
  const handled = new Set(view.leftOut.map(s => `skill '${s.name}' was left out: `))
  for (const w of view.warnings) {
    if ([...handled].some(h => w.startsWith(h))) continue
    out.push(...(fromWarning(w) ?? []))
  }
  const pct = Math.round((view.package.bytes / PACKAGE_LIMITS.totalBytes) * 100)
  if (pct >= NEAR_LIMIT * 100) out.push(pkg('.', `the worker package is ${pct}% of the size limit (${Math.round(view.package.bytes / 1024)} KB of ${PACKAGE_LIMITS.totalBytes / 1024} KB); over it, no job can start.`, 'Shorten the instructions, move rarely used skills or large notes out, or split the longest memory notes.'))
  return out
}

/** One entry of the fingerprint: where, and its size and mtime (a link's own, then its target's). */
async function mark(path: string): Promise<string> {
  const l = await lstat(path).catch(() => null)
  if (!l) return `${path}:-`
  const t = l.isSymbolicLink() ? await stat(path).catch(() => null) : l
  return `${path}:${l.isSymbolicLink() ? 'l' : ''}${t ? `${t.size}:${t.mtimeMs}` : '-'}`
}

async function skillMarks(dir: string, depth: number, out: Promise<string>[]): Promise<void> {
  for (const n of (await readdir(dir).catch(() => [] as string[])).sort()) {
    if (n.toLowerCase() === '.git') continue
    const p = join(dir, n)
    out.push(mark(p))
    if (depth < 6 && (await lstat(p).catch(() => null))?.isDirectory()) await skillMarks(p, depth + 1, out)
  }
}

/**
 * A cheap fingerprint of everything the packer reads for a card-less package: the instruction files and the files they
 * `@`-import, the MCP list, every file under the skills folder and every file of the memory folder (names, sizes,
 * mtimes; nothing is read but the two instruction files), and every .gitattributes that could say what git-crypt keeps. Same
 * fingerprint, same package.
 */
export async function packageFingerprint(botDir: string): Promise<string> {
  const marks: Promise<string>[] = []
  for (const f of ['CLAUDE.md', 'AGENTS.md', '.mcp.json']) marks.push(mark(join(botDir, f)))
  // The attributes files that say what git-crypt keeps (lib/jobs/git-crypt.ts): one changed can change what is left out.
  const attrDirs = new Set<string>([join(botDir, '.claude'), join(botDir, 'jobs')])
  for (let d = resolve(botDir); ; d = dirname(d)) {
    attrDirs.add(d)
    marks.push(mark(join(d, '.git', 'info', 'attributes')))
    if (dirname(d) === d) break
  }
  for (const f of ['CLAUDE.md', 'AGENTS.md']) {
    const text = await readFile(join(botDir, f), 'utf8').catch(() => '')
    for (const m of text.matchAll(/^\s*@(\S+)\s*$/gm)) {
      const at = resolve(botDir, m[1]!)
      marks.push(mark(at))
      for (let d = dirname(at); d.startsWith(resolve(botDir)) && !attrDirs.has(d); d = dirname(d)) attrDirs.add(d)
    }
  }
  for (const d of [...attrDirs].sort()) marks.push(mark(join(d, '.gitattributes')))
  await skillMarks(join(botDir, '.claude', 'skills'), 0, marks)
  for (const n of (await readdir(join(botDir, 'memory')).catch(() => [] as string[])).sort()) marks.push(mark(join(botDir, 'memory', n)))
  return (await Promise.all(marks)).join('\n')
}

/** The last checks of each agent with the fingerprint they were made from: the dashboard asks every minute, and a build reads every note and skill. */
const cache = new Map<string, { print: string; found: Finding[] }>()
let builds = 0
/** How many packages the checks have built (for tests). */
export const packageBuilds = (): number => builds

async function build(botDir: string, name: string): Promise<Finding[]> {
  builds++
  try {
    const built = await buildAgentPackage({ id: name, name, dir: botDir }, undefined, [], { jobId: 'j-check', now: Date.now(), sharedMemoryDir: join(dirname(botDir), 'shared', 'memory') })
    return packageFindings(packageView(built))
  } catch (e) {
    return [pkg('.', `the worker package cannot be built: ${e instanceof Error ? e.message : String(e)}.`, 'Fix what is named above in the agent\'s own files; the Package tab shows the same package.')]
  }
}

/** The package checks for the agent in `botDir`, rebuilt only when a file the packer reads has changed. A package that cannot be built is itself one check. */
export async function packageChecks(botDir: string, name: string): Promise<Finding[]> {
  const print = await packageFingerprint(botDir)
  const hit = cache.get(botDir)
  if (hit && hit.print === print) return hit.found
  const found = await build(botDir, name)
  if (cache.size >= 64) cache.delete(cache.keys().next().value!)
  cache.set(botDir, { print, found })
  return found
}

/** `a job package would carry N of M notes` for `agent brain-check`, or null when the agent has no memory folder. */
export async function memoryReachLine(botDir: string, name: string, home?: string): Promise<string | null> {
  try {
    const now = Date.now()
    const messages = await gatherRecentMessages(home ?? defaultHarnessHome(), name, { now })
    const built = await buildAgentPackage({ id: name, name, dir: botDir }, undefined, [], { jobId: 'j-check', now, sharedMemoryDir: join(dirname(botDir), 'shared', 'memory'), messages })
    const r = built.memoryReach
    const msgs = `a job package would carry: ${messagesLine(messages).toLowerCase()}\n`
    if (!r) return msgs
    return `a job package would carry ${r.carried} of ${r.reachable} reachable memory notes (${r.onDisk} on disk)\n${msgs}`
  } catch { return null }
}
