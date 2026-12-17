#!/usr/bin/env node
// A tiny stdio MCP server for scripts/probes/skill-loading.sh: one tool, named by the first argument,
// that answers "pong". Newline-delimited JSON-RPC, no dependencies. Runs under node or bun.
const toolName = process.argv[2] || 'ping'
let buf = ''
const send = msg => process.stdout.write(JSON.stringify(msg) + '\n')
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    let req
    try { req = JSON.parse(line) } catch { continue }
    if (req.id === undefined) continue // a notification
    const reply = result => send({ jsonrpc: '2.0', id: req.id, result })
    switch (req.method) {
      case 'initialize':
        reply({ protocolVersion: req.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'tiny-mcp', version: '1.0.0' } })
        break
      case 'tools/list':
        reply({ tools: [{ name: toolName, description: 'Probe tool: answers pong.', inputSchema: { type: 'object', properties: {} } }] })
        break
      case 'tools/call':
        reply({ content: [{ type: 'text', text: 'pong' }] })
        break
      case 'ping':
        reply({})
        break
      default:
        send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found' } })
    }
  }
})
process.stdin.on('end', () => process.exit(0))
