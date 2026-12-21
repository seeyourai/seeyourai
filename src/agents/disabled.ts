// Disabled agents: declared and kept, but never started. One setting in the agent's own declaration
// (bots/<name>.env), so it belongs to this computer, outlives the daemon and an update, and the
// declaration, folder, history, board and channel settings stay as they are.
//
// Every path that can make an agent run goes through assertNotDisabled (docs/USING.md lists them):
// startDetached (agent start/run, the service's launch, a new agent's first start), restart,
// the tick (no schedules fire), the watchdog loop, and the fleet verbs. Sleep is different: the
// things that wake a sleeping agent never wake a disabled one.

/** AGENT_DISABLED=1 in the declaration. Anything else, or unset, is enabled. */
export const DISABLED_KEY = 'AGENT_DISABLED'

export function isDisabled(raw: Readonly<Record<string, string | undefined>> | undefined | null): boolean {
  return /^(1|true|yes|on)$/i.test((raw?.[DISABLED_KEY] ?? '').trim())
}

/** What every refusal says: plain words, and the command that undoes it. */
export const disabledSays = (name: string): string =>
  `${name} is disabled: nothing starts it. Turn it back on with: seeyourai agent enable ${name}`

/** Raised by assertNotDisabled; callers that skip a disabled agent catch it by type. */
export class AgentDisabledError extends Error {}

/** The one check. Throws AgentDisabledError when the declaration says disabled. */
export function assertNotDisabled(name: string, raw: Readonly<Record<string, string | undefined>> | undefined | null): void {
  if (isDisabled(raw)) throw new AgentDisabledError(disabledSays(name))
}
