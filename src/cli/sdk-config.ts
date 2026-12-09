// `seeyourai agent config <agent> sdk | sdk-key | sdk-workspace | sdk-retry`: a Claude Agent SDK
// agent's settings (lib/harness/sdk-auth.ts), through the same write path as the dashboard. The
// key is read from stdin or a hidden prompt, never from argv, and is never printed.

import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { AGENT_INBOX } from '../lib/harness/antigravity.ts'
import { parseSdkStatus, redactSecrets, SDK_QUEUE, SDK_STATUS } from '../lib/harness/sdk.ts'
import { readSdkSettings, removeSdkKey, setSdkKey, setSdkWorkspace, type SdkPaths } from '../lib/harness/sdk-auth.ts'
import { SdkQueue } from '../lib/harness/sdk-queue.ts'

export const SDK_CONFIG_USAGE = [
  '  seeyourai agent config <agent> sdk          [this agent\'s config] its Claude Agent SDK settings (whether a key is set, never the key)',
  '  seeyourai agent config <agent> sdk-key [--remove]',
  '                                       set its Anthropic API key from stdin or a hidden prompt (never on the command line), or remove it',
  '  seeyourai agent config <agent> sdk-workspace <id> | --clear',
  '                                       the anthropic-workspace-id it sends (only for an organization-scoped key)',
  '  seeyourai agent config <agent> sdk-retry [--discard]',
  '                                       resend the turns a stop cut off (their tools may already have acted), or drop them',
]

export interface SdkCliDeps {
  home: string
  botsDir: string
  /** The key, typed or piped: one line. */
  readKey: () => Promise<string>
  out: (lines: string[]) => void
}

async function botDirOf(d: SdkCliDeps, bot: string): Promise<string> {
  const raw = parseEnvFile(await readFile(botEnvPath(d.botsDir, bot), 'utf8'))
  return declaredBotDir(d.home, bot, raw)
}

/** Returns false when `sub` is not one of these. Throws a message to show on a refusal. */
export async function sdkConfig(d: SdkCliDeps, bot: string, sub: string, rest: string[]): Promise<boolean> {
  const paths: SdkPaths = { seeyouraiHome: d.home, botsDir: d.botsDir, bot }
  switch (sub) {
    case 'sdk': {
      const s = await readSdkSettings(paths)
      const raw = parseEnvFile(await readFile(botEnvPath(d.botsDir, bot), 'utf8'))
      const dir = declaredBotDir(d.home, bot, raw)
      const st = parseSdkStatus(await readFile(join(dir, '.watchdog', SDK_STATUS), 'utf8').catch(() => null))
      d.out([
        `${bot}: ${harnessOf(raw).harness.kind === 'claude-agent-sdk' ? 'runs on the Claude Agent SDK (experimental)' : 'does not run on the Claude Agent SDK (BOT_HARNESS=claude-agent-sdk selects it)'}`,
        `  API key:      ${s.keyConfigured ? 'configured' : 'not set'}`,
        `  workspace ID: ${s.workspaceId || '(none)'}`,
        `  model:        ${s.model || '(SDK default)'}`,
        `  effort:       ${s.effort || '(model default)'}`,
        ...(st ? [`  runner:       ${st.state}${st.initialized ? ', initialized' : ''}${st.providerOk ? ', Anthropic answered' : ''}${st.interrupted ? `, ${st.interrupted} failed or cut-off turn(s) held` : ''}`] : []),
        ...(st?.error ? [`  last error:   ${redactSecrets(st.error)}`] : []),
      ])
      return true
    }
    case 'sdk-key': {
      if (rest.includes('--remove')) {
        await removeSdkKey(paths)
        d.out([`Removed ${bot}'s API key. It applies when ${bot} next restarts.`])
        return true
      }
      if (rest.some(a => !a.startsWith('--'))) throw new Error('the key is never taken on the command line: pipe it in, or run this at a terminal to be asked')
      const key = (await d.readKey()).trim()
      try {
        await setSdkKey({ ...paths, botDir: await botDirOf(d, bot) }, key)
      } catch (e) {
        throw new Error(redactSecrets(e instanceof Error ? e.message : String(e), [key]))
      }
      d.out([`Saved ${bot}'s API key (private file, not shown). It applies when ${bot} next restarts: seeyourai agent restart ${bot}`, `Turns held after a failure are not sent again by themselves; after the restart: seeyourai agent config ${bot} sdk-retry`])
      return true
    }
    case 'sdk-workspace': {
      const v = rest.includes('--clear') ? '' : (rest[0] ?? '')
      if (!v && !rest.includes('--clear')) throw new Error('usage: seeyourai agent config <agent> sdk-workspace <id> | --clear')
      await setSdkWorkspace(paths, v)
      d.out([v ? `${bot} sends anthropic-workspace-id: ${v} from its next start.` : `${bot} sends no workspace ID from its next start.`])
      return true
    }
    case 'sdk-retry': {
      const state = join(await botDirOf(d, bot), '.watchdog')
      const q = new SdkQueue(join(state, SDK_QUEUE), join(state, AGENT_INBOX))
      if (rest.includes('--discard')) d.out([`Dropped ${q.discardInterrupted()} held turn(s).`])
      else d.out([`Put ${q.retry()} message(s) back in the queue; the runner sends them with its next turn.`])
      return true
    }
    default:
      return false
  }
}
