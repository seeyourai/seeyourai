// Whether an agent was made by `seeyourai provision add` (src/new-agent/provision.ts): the keys that command writes into its
// declaration, read here so knowing what an agent is does not load what makes one.

/** A lowercase UUID v4. Only v4: the bot name is the leading hex, which in a time-ordered
 *  UUID is a timestamp, so users created close together would collide. */
const EXTERNAL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** Normalise + validate an external id. Uppercase hex is accepted and lowercased; nothing else is. */
export function parseExternalId(raw: string): string | null {
  const id = String(raw ?? '').trim().toLowerCase()
  return EXTERNAL_ID_RE.test(id) ? id : null
}

export const ENV_MARKER = 'PROVISIONED'
export const ENV_APP = 'PROVISIONED_APP'
export const ENV_EXTERNAL_ID = 'PROVISIONED_EXTERNAL_ID'
export const ENV_APPROVER_BOT = 'PROVISIONED_APPROVER_BOT'
export const ENV_PROFILE = 'PROVISIONED_PROFILE'

/** Was this bot made by `provision add`? All three provenance keys, or no. */
export function isProvisionedEnv(env: Record<string, string | undefined>): boolean {
  return env[ENV_MARKER] === '1' && !!env[ENV_APP] && !!parseExternalId(env[ENV_EXTERNAL_ID] ?? '')
}

