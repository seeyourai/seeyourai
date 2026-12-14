// `seeyourai mail setup <bot>`: give a bot the mail CHANNEL. Idempotent.
//   1. merges the `mail` server into the bot's .mcp.json,
//   2. puts the channel flag in BOT_CMD, in its .env.
// The server imports no packages, so nothing is installed for it.
//
// It does NOT restart the bot: a restart drops an unsubmitted draft, so that is the operator's
// call.

import { existsSync } from 'node:fs'
import { readFile, writeFile, chmod } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { mailServerSpec, mergeMcpServer, ensureChannelFlag, missingChannelServer } from '../lib/channels/channel-setup.ts'
import { isMaintainerEnv } from '../lib/bot/maintainer-role.ts'

export interface MailSetupReport {
  bot: string
  botDir: string
  harnessDir: string
  mcpChanged: boolean
  mcpUnparseable: boolean
  cmdChanged: boolean
  newCmd: string
  needsRestart: boolean
}

export async function mailSetup(
  botsDir: string,
  bot: string,
  selfHarnessDir: string,
): Promise<MailSetupReport> {
  const envPath = join(botsDir, `${bot}.env`)
  let envText: string
  try {
    envText = await readFile(envPath, 'utf8')
  } catch {
    throw new Error(`no such agent declaration: ${envPath}`)
  }
  const env = parseEnvFile(envText)
  // The Maintainer takes instructions from its owner only: no mail reaches it (docs/MAINTAINER.md).
  if (isMaintainerEnv(env)) throw new Error(`${bot} is this computer's Maintainer, which has no mail: only its owner talks to it, in the dashboard`)
  const harnessDir = env.SEEYOURAI_DIR ? expandTilde(env.SEEYOURAI_DIR) : selfHarnessDir
  const botDir = expandTilde(env.BOT_DIR || join(dirname(botsDir), 'checkouts', bot))
  if (!existsSync(botDir)) {
    throw new Error(`${bot}: ${botDir} does not exist yet` + (env.BOT_REPO ? ` — clone it first:  seeyourai agent run ${bot}` : ''))
  }
  const missing = missingChannelServer('mail', harnessDir)
  if (missing) throw new Error(`${bot}: ${missing}`)

  // 1) .mcp.json — merge the mail server, preserving everything else.
  const mcpPath = join(botDir, '.mcp.json')
  const existingMcp = existsSync(mcpPath) ? await readFile(mcpPath, 'utf8') : null
  const spec = mailServerSpec(harnessDir)
  const merge = mergeMcpServer(existingMcp, 'mail', spec)
  const mcpUnparseable = !!existingMcp && existingMcp.trim() !== '' && !merge.changed && (() => {
    try { JSON.parse(existingMcp); return false } catch { return true }
  })()
  if (merge.changed) await writeFile(mcpPath, merge.json)

  // 2) BOT_CMD — ensure the channel flag, persisted to the .env.
  const flag = ensureChannelFlag(env.BOT_CMD || 'claude')
  if (flag.changed) {
    await writeFile(envPath, setLiveEnvLine(envText, 'BOT_CMD', flag.cmd))
    await chmod(envPath, 0o600).catch(() => {})
  }

  return {
    bot,
    botDir,
    harnessDir,
    mcpChanged: merge.changed,
    mcpUnparseable,
    cmdChanged: flag.changed,
    newCmd: flag.cmd,
    needsRestart: merge.changed || flag.changed,
  }
}

export function formatMailSetup(r: MailSetupReport): string {
  const lines: string[] = []
  lines.push(`mail setup: ${r.bot}`)
  if (r.mcpUnparseable) {
    lines.push(`  ⚠️  ${r.botDir}/.mcp.json is not valid JSON — left untouched. Fix it by hand, then re-run.`)
  } else {
    lines.push(`  .mcp.json  ${r.mcpChanged ? 'added mail server ✅' : 'already had mail ✓'}`)
  }
  lines.push(`  BOT_CMD    ${r.cmdChanged ? 'added channel flag ✅' : 'already loads the channel ✓'}`)
  if (r.cmdChanged) lines.push(`             → ${r.newCmd}`)
  if (r.needsRestart) lines.push(`  → applies at the next start. If ${r.bot} is running (this drops any unsubmitted draft in its session): seeyourai agent restart ${r.bot}`)
  else lines.push(`  → already provisioned; nothing to restart.`)
  return lines.join('\n')
}
