// `seeyourai mail setup <bot>`: give a bot the mail CHANNEL. Idempotent.
//   1. merges the `mail` server into the bot's .mcp.json,
//   2. puts the channel flag in BOT_CMD, in its .env,
//   3. installs the channel server's deps if missing on this host.
//
// It does NOT restart the bot: a restart drops an unsubmitted draft, so that is the operator's
// call.

import { existsSync } from 'node:fs'
import { readFile, writeFile, chmod } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { execCapture, execGroup } from '../lib/system/proc.ts'
import { mailServerSpec, mergeMcpServer, ensureChannelFlag } from '../lib/channels/channel-setup.ts'

export interface MailSetupReport {
  bot: string
  botDir: string
  harnessDir: string
  mcpChanged: boolean
  mcpUnparseable: boolean
  cmdChanged: boolean
  newCmd: string
  depsPresent: boolean
  depsInstalled: boolean
  depsError?: string
  needsRestart: boolean
}

export async function mailSetup(
  botsDir: string,
  bot: string,
  selfHarnessDir: string,
  opts: { install?: boolean } = {},
): Promise<MailSetupReport> {
  const envPath = join(botsDir, `${bot}.env`)
  let envText: string
  try {
    envText = await readFile(envPath, 'utf8')
  } catch {
    throw new Error(`no such bot declaration: ${envPath}`)
  }
  const env = parseEnvFile(envText)
  const harnessDir = env.SEEYOURAI_DIR ? expandTilde(env.SEEYOURAI_DIR) : selfHarnessDir
  const botDir = expandTilde(env.BOT_DIR || join(dirname(botsDir), 'checkouts', bot))
  if (!existsSync(botDir)) {
    throw new Error(`${bot}: ${botDir} does not exist yet` + (env.BOT_REPO ? ` — clone it first:  seeyourai bot run ${bot}` : ''))
  }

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

  // 3) Channel server deps on THIS host (gitignored, so a pull doesn't bring them).
  // A binary has the server and its packages built in.
  const depsDir = join(harnessDir, 'channels', 'mail', 'node_modules')
  let depsPresent = compiledBinary() !== null || existsSync(depsDir)
  let depsInstalled = false
  let depsError: string | undefined
  if (!depsPresent && opts.install !== false) {
    const r = await execCapture(['bun', 'install'], { cwd: join(harnessDir, 'channels', 'mail') }).catch(e => ({ code: 1, stdout: '', stderr: String(e) }))
    if (r.code === 0) {
      depsPresent = existsSync(depsDir)
      depsInstalled = depsPresent
    } else {
      depsError = r.stderr.trim().split('\n').slice(-1)[0] || `bun install exited ${r.code}`
    }
  }

  return {
    bot,
    botDir,
    harnessDir,
    mcpChanged: merge.changed,
    mcpUnparseable,
    cmdChanged: flag.changed,
    newCmd: flag.cmd,
    depsPresent,
    depsInstalled,
    depsError,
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
  if (r.depsPresent) lines.push(`  deps       channel server deps present ✓${r.depsInstalled ? ' (installed just now)' : ''}`)
  else lines.push(`  deps       ⚠️  channel server deps missing in ${r.harnessDir}/channels/mail${r.depsError ? ` (bun install failed: ${r.depsError})` : ''} — run \`bun install\` there`)
  if (r.needsRestart) lines.push(`  → applies at the next start. If ${r.bot} is running (this drops any unsubmitted draft in its session): seeyourai bot restart ${r.bot}`)
  else lines.push(`  → already provisioned; nothing to restart.`)
  return lines.join('\n')
}

/** The packages a channel server imports, installed when missing. Returns why not, or null.
 *  The checkout's own node_modules serve it too: bun looks upward. */
export async function ensureChannelDeps(harnessDir: string, channel: string): Promise<string | null> {
  if (compiledBinary()) return null // built into the binary, packages and all
  const dir = join(harnessDir, 'channels', channel)
  const have = () => [dir, harnessDir].some(d => existsSync(join(d, 'node_modules', '@modelcontextprotocol', 'sdk')))
  if (have()) return null
  const r = await execGroup(['bun', 'install'], { cwd: dir, timeoutMs: 5 * 60_000 })
  if (have()) return null
  if (r.ended) return 'bun install was not done after 5 minutes'
  return r.stderr.trim().split('\n').slice(-1)[0] || `bun install exited ${r.code}`
}
