#!/usr/bin/env bun
/**
 * probe — a channel server that does nothing, for `seeyourai delivery check`.
 *
 * It declares the channel capability and has no tools. A throwaway Claude Code started with
 * it as its only channel logs, for this server, either "Channel notifications registered" or
 * why it skipped them (organization policy, ...). That is all the check reads
 * (src/commands/channels-check.ts). It sends nothing and touches no files.
 */
import { StdioMcpServer } from '../stdio-mcp.ts'
import { exitWhenOrphaned } from '../follow.ts'

const mcp = new StdioMcpServer(
  { name: 'probe', version: '0.1.0' },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } } },
)
mcp.onRequest('tools/list', async () => ({ tools: [] }))
await mcp.connect()
exitWhenOrphaned(s => process.stderr.write(`probe: ${s}\n`))
