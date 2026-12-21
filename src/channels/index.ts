// Channels: how messages reach an agent. Each is an MCP server its AI program is started with (mail, web, schedules, Telegram), named in
// `.mcp.json` and in its launch command.
//
//   channel('mail').addTo(mcpJson, harnessDir)       one server: its entry, and its place in the launch command
//   await agentChannels(agent).status()              which of an agent's channels are up, and why one is not
//   deliveryOf(agent)                                 pushed over channels, or typed into its session, and why
//   channelsOn(home).text()                           does Claude Code allow channels on this computer
//
// Other doors: ./command.ts (the channels in a launch command, pure), ./view.ts (shapes for the dashboard page), ./launch.ts (making
// ready, planning and watching a launch, for the code that starts an agent) and ./app.ts (the dashboard's check, for the program that
// puts the pieces together). The servers themselves are other processes (channels/).

// One server.
/** `ensureChannelFlag`: any server by name, someone's own included. */
export { channel, CHANNEL_SERVERS, ensureChannelFlag, isChannelServerSpec, type McpServerSpec, mergeMcpServer } from './setup.ts'
export { isChannelServerCommand } from './stale-servers.ts'
export { hasMailChannel, hasWebServer, mcpServerDeclared } from './status.ts'

// One agent.
export { type AgentChannels, agentChannels, type ChannelAgent, expectedChannels, expectedChannelStates } from './agent.ts'
export { type BotChannelStatus, type ChannelState, type DeclaredChannel, formatChannelStatus, webOverMcp } from './status.ts'
export { describeFreshFailures } from './auth-cache.ts'
export { applyTypedDelivery, type DeliveryStatus, unavailableText } from './delivery.ts'
export { deliveryOf } from './delivery-record.ts'
/** Set while the owner has been told that a channel does not start. */
export { CHANNEL_ALERT_LATCH } from './alert-latch.ts'

// This computer.
export { type ComputerChannels, channelsOn } from './check-file.ts'
