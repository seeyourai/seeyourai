// Is this bot launched locked down? By PROVISIONED_PROFILE in its declaration, or by
// `--restricted` in BOT_CMD. Exported to the agent as BOT_RESTRICTED for its channel servers.
// channels/web/file-policy.ts mirrors this, and a test compares them.

/** `--restricted` as a flag of its own, not a prefix of another one. */
export const RESTRICTED_FLAG_RE = /(^|[\s'"])--restricted(?=$|[\s'"=;&|)])/

export function isRestrictedBot(raw: Readonly<Record<string, string | undefined>>, botCmd: string): boolean {
  if (RESTRICTED_FLAG_RE.test(botCmd)) return true
  const set = (v: string | undefined) => !!v && v !== '0'
  return set(raw.PROVISIONED) || set(raw.PROVISIONED_PROFILE)
}
