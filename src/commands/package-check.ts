// `seeyourai job package <agent> --check`: a LOCAL self-test of the agent package. It builds the package for each agent
// (or one) exactly as a job or a clone would get it, and fails loudly when something it should carry is missing:
// the instructions, a skill, a memory note the indexes reach, or the recent conversation. Nothing is sent anywhere.

import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildAgentPackage, JOB_TOOL_NAMES, PackageError } from '../lib/jobs/agent-package.ts'
import { ENCRYPTED_WHY } from '../lib/jobs/git-crypt.ts'
import { botsDirOf, declaredFiles } from '../lib/bot/bot-roster.ts'
import { declaredBot } from './bot-lifecycle.ts'
import { listThreads } from './chat.ts'
import { gatherRecentMessages, messagesLine, stateFor } from './recent-messages.ts'

export interface AgentCheck { agent: string; ok: boolean; lines: string[]; problems: string[] }

/** The skills on disk under the agent's own .claude/skills (a folder with a SKILL.md). */
// A skill linked in from the framework's runtime (<home>/runtime/..., the built-in skills) is not the
// agent's own: every computer that runs a job has it from its own install, so it is never packaged.
async function skillsOnDisk(dir: string): Promise<string[]> {
  const root = join(dir, '.claude', 'skills')
  const fromRuntime = async (n: string) => (await lstat(join(root, n)).catch(() => null))?.isSymbolicLink() === true
    && /[\\/]runtime[\\/]/.test(await realpath(join(root, n)).catch(() => ''))
  const out: string[] = []
  for (const n of await readdir(root).catch(() => [] as string[])) if ((await stat(join(root, n, 'SKILL.md')).catch(() => null))?.isFile() && !(await fromRuntime(n))) out.push(n)
  return out.sort()
}

export async function checkAgentPackage(home: string, agent: string, dir: string, now: number): Promise<AgentCheck> {
  const problems: string[] = []
  const lines: string[] = []
  try {
    const messages = await gatherRecentMessages(home, agent, { now })
    const state = await stateFor(dir)
    const built = await buildAgentPackage({ id: agent, name: agent, dir }, undefined, [], { jobId: 'j-check', now, sharedMemoryDir: join(dirname(dir), 'shared', 'memory'), tools: JOB_TOOL_NAMES, messages, ...(state.text ? { state: state.text } : {}), ...(state.leftOut ? { leftOut: state.leftOut } : {}) })
    const paths = built.parts.map(p => p.path)
    // Instructions: a real text, not the empty stand-in.
    const agents = built.parts.find(p => p.path === 'AGENTS.md')
    lines.push(`Instructions: ${agents ? `${agents.bytes} bytes` : 'MISSING'}`)
    if (!agents) problems.push('the package has no instructions (AGENTS.md)')
    else if (!(await stat(join(dir, 'CLAUDE.md')).catch(() => null)) && !(await stat(join(dir, 'AGENTS.md')).catch(() => null))) problems.push('the agent has no CLAUDE.md or AGENTS.md, so the package carries only a stand-in title')
    // Skills: every skill folder on disk must be in the package.
    const onDisk = await skillsOnDisk(dir)
    const carried = new Set(paths.filter(p => p.startsWith('skills/') && p.endsWith('/SKILL.md')).map(p => p.split('/')[1]!))
    lines.push(`Skills: ${carried.size} of ${onDisk.length} on disk`)
    // A skill git-crypt keeps is left out on purpose (named in the warnings): not a problem.
    const encrypted = new Set(built.warnings.flatMap(w => { const m = /^skill '([^']+)' was left out: (.*)$/.exec(w); return m && m[2]!.startsWith(ENCRYPTED_WHY) ? [m[1]!] : [] }))
    for (const s of onDisk) if (!carried.has(s) && !encrypted.has(s)) problems.push(`skill '${s}' is on disk but not in the package`)
    if (encrypted.size) lines.push(`(${encrypted.size} skill${encrypted.size === 1 ? '' : 's'} ${ENCRYPTED_WHY} left out on purpose: ${[...encrypted].join(', ')})`)
    // Memory: every note the indexes reach must be carried.
    const r = built.memoryReach
    if (r) {
      lines.push(`Memory: ${r.carried} of ${r.reachable} reachable notes (${r.onDisk} on disk)`)
      if (r.carried < r.reachable) problems.push(`the package carries ${r.carried} of ${r.reachable} reachable memory notes`)
      if (r.onDisk > 0 && r.reachable === 0) problems.push(`${r.onDisk} memory notes are on disk but none is reachable from memory/MEMORY.md or a topic index it links`)
    } else lines.push('Memory: none (no memory folder)')
    // Pointers: paths the instructions name that the package does not carry (rewritten, so nobody follows a dead path).
    if (built.notCarried?.length) lines.push(`Pointers not in this package (rewritten to "ask for it"): ${built.notCarried.join(', ')}`)
    // Messages: when the agent has been talked to, the package must carry some of it.
    lines.push(messagesLine(messages), state.line)
    const recent = (await listThreads(home, agent).catch(() => [])).filter(t => t.lastTs)
    const carriedMessages = paths.filter(p => p.startsWith('messages/')).length
    if (recent.length > messages.privateThreads && carriedMessages === 0) problems.push(`${recent.length} thread${recent.length === 1 ? ' was' : 's were'} with messages on disk but the package carries no messages`)
    if (messages.privateThreads) lines.push(`(${messages.privateThreads} private thread${messages.privateThreads === 1 ? '' : 's'} left out on purpose)`)
    for (const w of built.warnings) if (w.startsWith('WARNING:')) problems.push(w.replace(/^WARNING: /, ''))
  } catch (e) {
    problems.push(`the package cannot be built: ${e instanceof PackageError || e instanceof Error ? e.message : String(e)}`)
  }
  return { agent, ok: problems.length === 0, lines, problems }
}

/** Check one agent, or all declared on this computer. Text to print, and whether every agent passed. */
export async function runPackageCheck(home: string, only: string | undefined, now: number): Promise<{ text: string; ok: boolean }> {
  const names = only ? [only] : ((await declaredFiles(botsDirOf(home), { sort: true })) ?? []).map(f => f.name)
  if (!names.length) return { text: 'FAIL: no agents are declared on this computer; nothing to check\n', ok: false }
  const out: string[] = []
  let ok = true
  for (const name of names) {
    const bot = await declaredBot(home, name)
    if (!bot) { out.push(`${name}: FAIL: no agent called '${name}' on this computer`); ok = false; continue }
    const r = await checkAgentPackage(home, name, bot.dir, now)
    out.push(`${name}: ${r.ok ? 'OK' : 'FAIL'}`, ...r.lines.map(l => `  ${l}`), ...r.problems.map(p => `  FAIL: ${p}`))
    if (!r.ok) ok = false
  }
  out.push(ok ? `All ${names.length} package${names.length === 1 ? '' : 's'} complete.` : 'Package check FAILED: a job or clone would start with something missing.')
  return { text: `${out.join('\n')}\n`, ok }
}
