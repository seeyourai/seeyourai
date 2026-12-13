/** Dashboard route for a clone's chat, shared by the board and the UI. */
export const cloneHref = (agent: string, id: string): string => `/bot/${encodeURIComponent(agent)}/clone/${encodeURIComponent(id)}`

/** Worker diagnostics that older versions saved as outgoing messages. */
export function isCloneDiagnostic(text: string): boolean {
  return /^Claude Code \d+\.\d+\.\d+(?:[-+][\w.-]+)?$|^· [\w.-]+$/.test(text.trim())
}
