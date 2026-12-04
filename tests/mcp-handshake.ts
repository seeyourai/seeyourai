// What Claude Code sends a channel server first. The servers deliver nothing until the
// `initialized` notification (channels/delivery-gate.ts), so a test standing in for Claude
// Code has to send it too.
export function handshake(proc: { stdin: unknown }): void {
  const stdin = proc.stdin as { write(s: string): unknown; flush?(): unknown }
  const send = (o: object) => stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
  send({ id: 0, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
  send({ method: 'notifications/initialized' })
  stdin.flush?.()
}
