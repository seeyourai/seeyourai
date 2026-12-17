// How a bot's schedules are delivered, and whether its launch command allows the channel:
// `seeyourai schedules channel|tracked <bot> on|off` (setScheduleDelivery), and the checks
// it and the tick share (channelRefusal, unfollowed). The delivery itself is
// schedule-channel.ts.

import { isMaintainerEnv } from '../lib/bot/maintainer-role.ts'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isMailboxName } from '../../channels/mail/mail.ts'
import { cmdArgs, flagValue } from '../lib/bot/bot-cmd.ts'
import { ensureChannelFlag, hasChannelFlag, mergeMcpServer, missingChannelServer, removeChannelFlag, removeMcpServer, schedulerServerSpec } from '../lib/channels/channel-setup.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { plainClaude } from '../lib/bot/provider.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { deliveryOf, type Delivery } from '../lib/bot/schedule-runs.ts'

type Env = Readonly<Record<string, string | undefined>>

function settingsText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return '' // none, or the settings themselves instead of a file
  }
}

/** Why the transcripts of a bot that is started like this are not where we would look, or null. */
export function unfollowed(botCmd: string, botDir = ''): string | null {
  const args = cmdArgs(botCmd)
  if (args.some(a => /^(CLAUDE_CONFIG_DIR|HOME)=/.test(a))) return 'its BOT_CMD sets CLAUDE_CONFIG_DIR or HOME, so its transcript is somewhere else'
  if (args.some(a => /^([({]*(cd|pushd|chdir)|-C|--chdir(=.*)?|--worktree(=.*)?|-w)$/.test(a))) return 'its BOT_CMD changes the folder, so its transcript is somewhere else'
  // A wrapper script can do any of this.
  const program = args.find(a => !/^[A-Za-z_]\w*=|^-/.test(a) && !/^(env|exec|command|nice|nohup|caffeinate)$/.test(a))
  if (!program || basename(program) !== 'claude') return 'its BOT_CMD does not start claude itself, so nobody can tell where its transcript is'
  const settings = flagValue(args, '--settings')
  if (settings && /CLAUDE_CONFIG_DIR/.test(settings + settingsText(resolve(botDir, expandTilde(settings))))) return 'the --settings in its BOT_CMD set CLAUDE_CONFIG_DIR, so its transcript is somewhere else'
  return null
}


const DEV_FLAG = '--dangerously-load-development-channels'

/** What stands in the way of the channel for this bot, or null. */
export function channelRefusal(raw: Env): string | null {
  const cmd = raw.BOT_CMD || 'claude'
  if (raw.BOT_PROVIDER) return 'it runs on another model provider, where Claude Code takes no channel messages (docs/OLLAMA.md). Its typed runs can be followed: seeyourai schedules tracked <bot> on'
  if (isRestrictedBot(raw, cmd)) return 'it is locked down: its channels are fixed by its profile'
  const lost = unfollowed(cmd, expandTilde(raw.BOT_DIR ?? ''))
  if (lost) return lost
  const args = cmdArgs(cmd)
  const config = flagValue(args, '--mcp-config')
  if (config === null ? args.includes('--strict-mcp-config') : !/^(\.\/)?\.mcp\.json$/.test(config)) return "its BOT_CMD takes its MCP servers from another file than .mcp.json (--mcp-config)"
  if (/(^|\s)--channels[= ]/.test(cmd) && !cmd.includes(DEV_FLAG))
    return `its BOT_CMD has --channels, which Claude Code drops next to a development channel. Put those names behind ${DEV_FLAG} instead, then run this again`
  if (!hasChannelFlag(cmd, 'scheduler')) {
    if (cmd.includes(`${DEV_FLAG}=`)) return `its BOT_CMD has ${DEV_FLAG}=…: write it with a space instead of the =, then run this again`
    if (!plainClaude(cmd)) return `its BOT_CMD is more than one plain claude command, so the flag could end up in the wrong place. Put "${DEV_FLAG} server:scheduler" into it by hand, then run this again`
  }
  return null
}

/** `seeyourai schedules channel|tracked <bot> on|off`. Returns what to print. */
export async function setScheduleDelivery(botsDir: string, bot: string, to: Delivery, selfHarnessDir: string): Promise<string[]> {
  const envPath = join(botsDir, `${bot}.env`)
  let text: string
  try {
    text = await readFile(envPath, 'utf8')
  } catch {
    throw new Error(`no such agent declaration: ${envPath}`)
  }
  const env = parseEnvFile(text)
  if (isMaintainerEnv(env)) throw new Error(`${bot} is this computer's Host, whose launch command is fixed`)
  const on = to === 'channel'
  const harnessDir = env.SEEYOURAI_DIR ? expandTilde(env.SEEYOURAI_DIR) : selfHarnessDir
  const botDir = expandTilde(env.BOT_DIR || join(dirname(botsDir), 'checkouts', bot))
  const mcpPath = join(botDir, '.mcp.json')
  const mcpText = existsSync(mcpPath) ? await readFile(mcpPath, 'utf8') : null
  if (on) {
    const no = channelRefusal(env)
    if (no) throw new Error(`${bot}: ${no}`)
    if (!isMailboxName(bot)) throw new Error(`${bot}: not a mailbox name`)
    if (!existsSync(botDir)) throw new Error(`${bot}: ${botDir} does not exist yet`)
    const missing = missingChannelServer('scheduler', harnessDir)
    if (missing) throw new Error(`${bot}: ${missing}`)
  } else if (to === 'tracked') {
    const lost = unfollowed(env.BOT_CMD || 'claude', botDir)
    if (lost) throw new Error(`${bot}: ${lost}`)
  }
  let mcpBroken = ''
  if (mcpText?.trim()) {
    try {
      JSON.parse(mcpText)
    } catch {
      mcpBroken = `${mcpPath} is not valid JSON`
      if (on) throw new Error(`${mcpBroken}. Nothing was changed; fix it by hand, then run this again`)
    }
  }

  // All that can fail comes before the first change.
  const servers = on ? mergeMcpServer(mcpText, 'scheduler', schedulerServerSpec(harnessDir)) : mcpBroken ? null : removeMcpServer(mcpText, 'scheduler')
  const mcp = servers?.changed ? servers.json : mcpText
  const flag = (on ? ensureChannelFlag : removeChannelFlag)(env.BOT_CMD || 'claude', 'scheduler')
  let next = flag.changed ? setLiveEnvLine(text, 'BOT_CMD', flag.cmd) : text
  const cmdChanged = next !== text
  // Leaving `tracked` is the owner's word, so it is written down: unset, an agent with a heartbeat is tracked.
  // Leaving `channel` returns to the default.
  const stay = to === 'type' && deliveryOf({ ...env, SCHEDULE_DELIVERY: undefined }) !== 'type'
  if (to !== deliveryOf(env) || (to === 'tracked' && env.SCHEDULE_DELIVERY !== 'tracked')) next = setLiveEnvLine(next, 'SCHEDULE_DELIVERY', stay ? 'type' : to === 'type' ? null : to)
  if (mcp !== null && mcp !== mcpText) await writeFile(mcpPath, mcp)
  if (next !== text) {
    await writeFile(envPath, next)
    await chmod(envPath, 0o600).catch(() => {})
  }

  const out = [`schedules of ${bot}: ${{ type: 'typed', tracked: 'typed, and followed', channel: 'by channel' }[to]}`]
  out.push(`  .mcp.json  ${mcpBroken ? `left alone: ${mcpBroken}. Take its "scheduler" server out by hand` : mcp === mcpText ? 'as it was' : on ? 'server added' : 'server removed'}${mcp === mcpText ? '' : ' (the rest is the same; its formatting may have changed)'}`)
  out.push(`  BOT_CMD    ${cmdChanged ? `→ ${parseEnvFile(next).BOT_CMD ?? 'claude'}` : 'as it was'}`)
  out.push(`  SCHEDULE_DELIVERY ${to}${to === 'type' ? (stay ? ' (set by you)' : '') : ''}`)
  if (mcp !== mcpText || cmdChanged) {
    out.push(`  The channel itself ${on ? 'loads' : 'goes'} at the next start: seeyourai agent restart ${bot}`)
    out.push(on ? '  Until then its schedules are still typed.' : '  Its schedules are typed from now on.')
  }
  return out
}
