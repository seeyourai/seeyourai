// MCP servers written into a program's config.toml.

export interface McpServerEntry { command: string; args: string[]; env?: Record<string, string> }

export const tomlStr = (s: string): string => JSON.stringify(s)

export const tomlKey = (k: string): string => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlStr(k))

/** Render `[mcp_servers.<name>]` TOML sections for project `config.toml` files. */
export function renderMcpServersToml(servers: Record<string, McpServerEntry>): string[] {
  const lines: string[] = []
  for (const [name, s] of Object.entries(servers)) {
    lines.push(`[mcp_servers.${tomlKey(name)}]`)
    lines.push(`command = ${tomlStr(s.command)}`)
    lines.push(`args = [${s.args.map(tomlStr).join(', ')}]`)
    if (s.env && Object.keys(s.env).length) lines.push(`env = { ${Object.entries(s.env).map(([k, v]) => `${tomlKey(k)} = ${tomlStr(v)}`).join(', ')} }`)
    lines.push('')
  }
  return lines
}
