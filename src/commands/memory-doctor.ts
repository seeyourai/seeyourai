// `seeyourai doctor`, per Claude Code agent: is its Claude Code auto memory going to its own inbox
// (lib/bot/memory-inbox.ts), and what else could reach it from the claude.ai account? One row per
// agent. Counts only: no note, skill or plugin is ever read, only counted by name in a folder.
// Reads the settings file the agent launches with, the install config, and two exact folders under
// Claude's own (skills/synced, plugins/synced) plus the old shared auto-memory folder of its brain.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { readDeclared, botsDirOf } from '../lib/bot/bot-roster.ts'
import { agentSettingsFile, memoryInboxDir, stopsAccountSync, usesMemoryInbox } from '../lib/bot/memory-inbox.ts'
import { billingSettingsFile, billsKey } from '../lib/bot/billing.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { escapeCwd } from '../lib/claude/transcript.ts'
import { expandTilde } from '../lib/core/paths.ts'
import type { MachineCheck } from './machine-check.ts'

export interface MemoryDoctorDeps {
  seeyouraiHome: string
  /** Claude Code's own folder (~/.claude, or CLAUDE_CONFIG_DIR). */
  claudeDir: string
}

const countIn = (dir: string, keep: (n: string) => boolean = () => true): number => {
  try { return readdirSync(dir).filter(keep).length } catch { return 0 }
}

/** The folder Claude Code used to share between every agent of one git repository: `<claude>/projects/<repo path>/memory`. */
function oldSharedBucket(claudeDir: string, brainDir: string): string | null {
  let real = brainDir
  try { real = realpathSync(brainDir) } catch { /* not there */ }
  let root = real
  for (let d = real; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) { root = d; break }
    if (dirname(d) === d) break
  }
  for (const p of [root, real, brainDir]) {
    const dir = join(claudeDir, 'projects', escapeCwd(p), 'memory')
    if (existsSync(dir)) return dir
  }
  return null
}

const row = (bot: string, state: MachineCheck['state'], detail: string, fix?: MachineCheck['fix']): MachineCheck => ({ id: 'memory-inbox', label: `Memory inbox (${bot})`, required: false, state, detail, fix })

/** One row per Claude Code agent. A shared inbox is a failure on both agents; the rest warn. */
export async function memoryInboxChecks(d: MemoryDoctorDeps): Promise<MachineCheck[]> {
  const declared = (await readDeclared(botsDirOf(d.seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []
  const stop = stopsAccountSync(d.seeyouraiHome)
  const syncedSkills = countIn(join(d.claudeDir, 'skills', 'synced'))
  const syncedPlugins = countIn(join(d.claudeDir, 'plugins', 'synced'))
  const synced = `${syncedSkills} synced skill${syncedSkills === 1 ? '' : 's'} and ${syncedPlugins} synced plugin${syncedPlugins === 1 ? '' : 's'} in Claude's own folders`

  const rows: { bot: string; problems: string[]; notes: string[]; fail: boolean; dir: string | null }[] = []
  for (const { name, env } of declared) {
    if (harnessOf(env as Record<string, string>).harness.kind !== 'claude-code' || (env.BOT_PROVIDER ?? '').trim()) continue
    const botCmd = env.BOT_CMD || 'claude'
    if (!usesMemoryInbox(env, botCmd)) {
      rows.push({ bot: name, problems: [], notes: ['has its own --settings (or is locked down): its memory settings are its own and not checked here'], fail: false, dir: null })
      continue
    }
    const file = billsKey(env) ? billingSettingsFile(d.seeyouraiHome, name) : agentSettingsFile(d.seeyouraiHome, name)
    let s: Record<string, unknown> | null = null
    try { s = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> } catch { /* not written yet */ }
    const problems: string[] = []
    const notes: string[] = []
    let dir: string | null = null
    let fail = false
    if (!s) problems.push('its settings file is not written yet (it is made at the next start)')
    else {
      dir = typeof s.autoMemoryDirectory === 'string' ? s.autoMemoryDirectory : null
      const own = memoryInboxDir(d.seeyouraiHome, name)
      if (!dir) { problems.push('auto memory is not sent to an inbox'); fail = true }
      else if (!isAbsolute(dir)) { problems.push(`the inbox path is not absolute (${dir})`); fail = true }
      else if (resolve(dir) !== own) { problems.push(`the inbox is not this agent's own (${dir})`); fail = true }
      if (s.autoDreamEnabled !== false) { problems.push('background memory consolidation (autoDreamEnabled) is not off'); fail = true }
      const off = s.syncClaudeAiSkills === false && s.syncClaudeAiPlugins === false
      if (off) notes.push('claude.ai skills/plugins sync is off for this agent')
      else if (stop) problems.push('the install setting stops account sync, but this settings file does not yet (it is updated at the next start)')
      else notes.push('account skills/plugins sync is on (install setting)')
    }
    const old = oldSharedBucket(d.claudeDir, expandTilde(env.BOT_DIR || join(d.seeyouraiHome, 'checkouts', name)))
    const oldN = old ? countIn(old, n => n.endsWith('.md') && n !== 'MEMORY.md') : 0
    if (old && oldN > 0) problems.push(`${oldN} note${oldN === 1 ? '' : 's'} in the old shared auto-memory folder ${old} (not imported; look at them with: ls ${old})`)
    rows.push({ bot: name, problems, notes, fail, dir })
  }

  // Two agents on one inbox would mix their notes.
  const byDir = new Map<string, string[]>()
  for (const r of rows) if (r.dir) byDir.set(resolve(r.dir), [...(byDir.get(resolve(r.dir)) ?? []), r.bot])
  for (const r of rows) {
    const others = r.dir ? (byDir.get(resolve(r.dir)) ?? []).filter(b => b !== r.bot) : []
    if (others.length) { r.problems.push(`shares its inbox with ${others.join(', ')}`); r.fail = true }
  }

  const checks = rows.map(r => {
    const state: MachineCheck['state'] = r.fail ? 'fail' : r.problems.length ? 'warn' : 'ok'
    const parts = [...r.problems, ...r.notes, ...(r.dir || r.problems.length || r.notes.length ? [synced] : [])]
    return row(r.bot, state, parts.length ? parts.join('; ') + '.' : 'ok.', r.fail ? { text: 'Restart the agent so seeyourai writes its settings again.', command: `seeyourai agent restart ${r.bot}` } : undefined)
  })
  return checks
}

/**
 * One row for the agents that have the same answer: the same state, text and fix print once, with
 * the agents listed. A fix that names the agent (restart it) differs per agent, so those stay apart.
 */
export function sameTogether(checks: MachineCheck[]): MachineCheck[] {
  const out: { c: MachineCheck; bots: string[] }[] = []
  for (const c of checks) {
    const bot = /^Memory inbox \((.*)\)$/.exec(c.label)?.[1]
    const same = bot === undefined ? undefined : out.find(o => o.bots.length > 0 && o.c.state === c.state && o.c.detail === c.detail && JSON.stringify(o.c.fix) === JSON.stringify(c.fix))
    if (same && bot !== undefined) same.bots.push(bot)
    else out.push({ c, bots: bot === undefined ? [] : [bot] })
  }
  return out.map(({ c, bots }) => bots.length > 1 ? { ...c, label: `Memory inbox (${bots.join(', ')})` } : c)
}
