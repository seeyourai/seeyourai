// The brain interface: six functions (find, read, remember, learn, list_agents, get_agent), each defined once (functions.ts).
// Everything else here is made from those definitions: the `seeyourai brain <verb>` commands and their help, and the MCP tool
// schemas. Callers use only this door.

export { BRAIN_API_VERBS, brainApiHelp, isApiCall, runBrainApiCli } from './cli.ts'
export { invoke } from './call.ts'
export { brainTools, callBrainTool, type McpTool } from './mcp.ts'
export type { ApiError, Caller, Outcome } from './types.ts'
