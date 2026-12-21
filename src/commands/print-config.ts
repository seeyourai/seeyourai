// The startup banner shown on every fresh launch.

import type { BotContext } from '../agents/index.ts'
import { bhBotHeadModelChannels, bhNetworkInfo, bhSystemInfo } from '../lib/system/system-info.ts'
import { brandName } from '../lib/core/brand.ts'

export async function printConfigBanner(ctx: BotContext): Promise<string> {
  const { headSha, model, channels } = await bhBotHeadModelChannels(ctx.botDir, ctx.botName, ctx.seeyouraiHome, ctx.provider?.model)
  const system = await bhSystemInfo()
  const network = await bhNetworkInfo()

  return `
┌─────────────────────────────────────────────────────────────────┐
│  🤖 ${brandName()}: ${ctx.botName}                                       │
├─────────────────────────────────────────────────────────────────┤
│  📍 Directory:    ${ctx.botDir}
│  📦 Git HEAD:     ${headSha}
│  🧠 Model:        ${model}
│  📡 Channels:     ${channels}
│  🕐 Session:      ${ctx.tmuxSession}
├─────────────────────────────────────────────────────────────────┤
│  🖥️  Machine:      ${system.osName} (${system.processor}, ${system.memTotal})
│  🌐 Hostname:     ${network.hostname}
│  🏠 LAN IP:       ${network.lanIp}
│  ☁️  Tailscale:    ${network.tailscaleIp}
├─────────────────────────────────────────────────────────────────┤
│  Config:          ~/.seeyourai/bots/${ctx.botName}.env
│  Logs:            ${ctx.logFile}
│  Info:            seeyourai agent info
│
└─────────────────────────────────────────────────────────────────┘

`
}
