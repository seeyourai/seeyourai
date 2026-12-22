// The functions as MCP tools: name, description and an inputSchema (JSON Schema), made from the same definitions the CLI uses.
// Served on stdio only, to a program on this computer (mcp-server.ts): over a network they would need their own security design.

import { invoke } from './call.ts'
import { FUNCTIONS } from './functions.ts'
import type { BrainFn, Caller, Outcome, Param } from './types.ts'

export interface McpTool { name: string; description: string; inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false } }

const schemaOf = (p: Param): Record<string, unknown> =>
  p.type === 'string[]' ? { type: 'array', items: { type: 'string' }, description: p.description } : { type: p.type, description: p.description }

const toolOf = (f: BrainFn): McpTool => ({
  name: f.name,
  description: `${f.description} Who may call: ${f.who}.`,
  inputSchema: { type: 'object', properties: Object.fromEntries(f.params.map(p => [p.name, schemaOf(p)])), required: f.params.filter(p => p.required).map(p => p.name), additionalProperties: false },
})

/** Every function as a tool. */
export const brainTools = (): McpTool[] => FUNCTIONS.map(toolOf)

/** One tool call: the result, or an error value; never a throw. */
export const callBrainTool = (name: string, args: Record<string, unknown>, caller: Caller): Promise<Outcome> => invoke(name, args, caller)
