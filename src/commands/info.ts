// `seeyourai bot info [bot]`.

import { bhBotHeadModelChannels, bhNetworkInfo, bhSystemInfo } from '../lib/system/system-info.ts'
import { resolveBotContext } from '../lib/bot/config.ts'
import { botEnvPath, botsDirOf, declaredFiles } from '../lib/bot/bot-roster.ts'
import { botDelivery } from './delivery.ts'

export async function infoReport(seeyouraiHome: string, selfHarnessDir: string, requestedBot?: string): Promise<string> {
  const system = await bhSystemInfo()
  const network = await bhNetworkInfo()

  const lines: string[] = []
  lines.push('')
  lines.push('┌─────────────────────────────────────────────────────────────────┐')
  lines.push('│  🖥️  SYSTEM INFORMATION                                          │')
  lines.push('└─────────────────────────────────────────────────────────────────┘')
  lines.push('')
  lines.push(`  OS:           ${system.osName}`)
  lines.push(`  Kernel:       ${system.kernelVersion}`)
  lines.push(`  Processor:    ${system.processor}`)
  lines.push(`  Memory:       ${system.memTotal}`)
  lines.push('')
  lines.push('┌─────────────────────────────────────────────────────────────────┐')
  lines.push('│  🌐 NETWORK INFORMATION                                         │')
  lines.push('└─────────────────────────────────────────────────────────────────┘')
  lines.push('')
  lines.push(`  Hostname:     ${network.hostname}`)
  lines.push(`  LAN IP:       ${network.lanIp}`)
  lines.push(`  Tailscale IP: ${network.tailscaleIp}`)
  lines.push('')

  if (requestedBot) {
    lines.push('┌─────────────────────────────────────────────────────────────────┐')
    lines.push(`│  🤖 AGENT CONFIGURATION: ${requestedBot}`)
    lines.push('└─────────────────────────────────────────────────────────────────┘')
    lines.push('')

    const envPath = botEnvPath(botsDirOf(seeyouraiHome), requestedBot)
    if (await Bun.file(envPath).exists()) {
      const ctx = await resolveBotContext({ selfHarnessDir, botEnvPath: envPath, botNameOverride: requestedBot })
      const { headSha, model, channels } = await bhBotHeadModelChannels(ctx.botDir, requestedBot, seeyouraiHome, ctx.provider?.model)
      lines.push(`  Directory:    ${ctx.botDir}`)
      lines.push(`  Git HEAD:     ${headSha}`)
      lines.push(`  Model:        ${model}`)
      lines.push(`  Channels:     ${channels}`)
      lines.push(`  Delivery:     ${botDelivery(ctx).text.replace(/^delivery: /, '')}`)
      lines.push(`  Session:      ${ctx.tmuxSession}`)
      lines.push('')
      lines.push(`  Config file:  ~/.seeyourai/bots/${requestedBot}.env`)
      lines.push('')
    } else {
      lines.push(`  ❌ Agent not found: ${requestedBot}`)
      lines.push('')
    }
  }

  lines.push('┌─────────────────────────────────────────────────────────────────┐')
  lines.push('│  📋 CONFIGURED AGENTS                                           │')
  lines.push('└─────────────────────────────────────────────────────────────────┘')
  lines.push('')
  const names = ((await declaredFiles(botsDirOf(seeyouraiHome), { sort: false })) ?? []).map(f => f.name)
  if (names.length) {
    for (const name of names) lines.push(`  • ${name}`)
  } else {
    lines.push('  (none configured)')
  }
  lines.push('')
  lines.push('  Manage via: seeyourai agent launch <agentname>')
  lines.push('')

  return lines.join('\n')
}
