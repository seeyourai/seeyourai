// `seeyourai credit-ai [on|off]`: whether commits and pull requests credit the AI (lib/bot/attribution.ts).

import { readdirSync, readFileSync } from 'node:fs'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import { creditsAi } from '../lib/bot/attribution.ts'
import { usesMemoryInbox } from '../lib/bot/memory-inbox.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { writeDefaults } from '../commands/install-defaults.ts'
import { die, say, SEEYOURAI_HOME } from './context.ts'
import { atTerminal } from './prompt.ts'
import type { Command } from './command.ts'

/** The Claude Code agents whose own launch settings seeyourai leaves alone, so they keep their own commit credit. */
export function agentsKeepingOwnSettings(home: string): string[] {
  const dir = botsDirOf(home)
  let files: string[] = []
  try { files = readdirSync(dir).filter(f => f.endsWith('.env')).sort() } catch { return [] }
  const out: string[] = []
  for (const f of files) {
    const name = f.slice(0, -'.env'.length)
    try {
      const raw = parseEnvFile(readFileSync(botEnvPath(dir, name), 'utf8')) as Record<string, string>
      if (harnessOf(raw).harness.kind !== 'claude-code' || (raw.BOT_PROVIDER ?? '').trim()) continue
      if (!usesMemoryInbox(raw, raw.BOT_CMD || 'claude')) out.push(name)
    } catch { /* unreadable: skipped */ }
  }
  return out
}

const creditAi: Command = {
  name: 'credit-ai',
  startsDaemon: false,
  help: [
    '  seeyourai credit-ai [on|off]         [whole computer] credit the AI in commits and pull requests? off = no Co-Authored-By line or session link from any Claude Code agent, clone or job; applies at an agent\'s next restart',
  ],
  async run(args) {
    if (args.length > 1 || (args[0] !== undefined && !['status', 'on', 'off'].includes(args[0]))) die('usage: seeyourai credit-ai [on | off]')
    const sub = args[0] ?? 'status'
    if (sub === 'on' || sub === 'off') {
      const refused = cliOwnerRefusal(process.env, atTerminal(), 'change whether commits credit the AI')
      if (refused) die(refused)
      await writeDefaults(SEEYOURAI_HOME, { creditAi: sub === 'on' ? null : false })
    }
    const credits = creditsAi(SEEYOURAI_HOME)
    const own = credits ? [] : agentsKeepingOwnSettings(SEEYOURAI_HOME)
    say([
      credits ? 'Credit the AI in commits and pull requests: on (Claude Code\'s own behaviour).' : 'Credit the AI in commits and pull requests: off. Claude Code agents, clones and jobs add no Co-Authored-By line or session link.',
      ...(sub !== 'status' ? ['Agents already running keep the old setting until their next restart (seeyourai agent restart <name>).'] : []),
      ...(own.length ? [`Not changed (their launch command has its own --settings, which seeyourai never edits): ${own.join(', ')}. Add "attribution": {"commit": "", "pr": "", "sessionUrl": false} to those settings to match.`] : []),
      'This is for Claude Code; other tools are not changed.',
    ])
  },
}

export const creditAiCommands: readonly Command[] = [creditAi]
