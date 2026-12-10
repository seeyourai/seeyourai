// WHAT A SIGNED-IN DEVICE MAY DO, beyond coming in. One table: each capability's name, what the
// devices page calls it, and its default. A session stores only what the owner set, as a field
// of the capability's own name on its record (`SessionRecord.terminal`); a field not set reads
// as the default here, so changing a default is ONE line below, and the owner's own choices keep
// their value. An instance-wide switch of the same name, where there is one, is an upper bound
// (commands/terminal-access).
//
// Only a signed-in session sets these (POST /api/devices/capability), never this machine's
// loopback, so no bot, mail, chat or tool can. Each is enforced where it is used, on the server.

export const CAPABILITIES = {
  /**
   * Type into sessions, start and end ad-hoc ones, and the full terminal (commands/terminal-access).
   * Default ON: the owner's call (12-08), "available by default for now". Set to false to make
   * every device ask first.
   */
  terminal: { label: 'Terminal', default: true, about: 'Type into agent sessions and open a full terminal on this computer.' },
} as const satisfies Record<string, { label: string; default: boolean; about: string }>

export type Capability = keyof typeof CAPABILITIES

export const isCapability = (name: unknown): name is Capability => typeof name === 'string' && Object.hasOwn(CAPABILITIES, name)

/** What the owner set on a session: a field per capability, absent = not set. */
export type CapabilitySettings = { [K in Capability]?: boolean }

/** Is this capability on for a session: what the owner set, else the default. */
export function capabilityOn(session: CapabilitySettings, name: Capability): boolean {
  const v = Object.hasOwn(session, name) ? session[name] : undefined
  return typeof v === 'boolean' ? v : CAPABILITIES[name].default
}

/** Every capability, as it stands for a session. */
export function capabilitiesOf(session: CapabilitySettings): Record<Capability, boolean> {
  return Object.fromEntries(Object.keys(CAPABILITIES).map(n => [n, capabilityOn(session, n as Capability)])) as Record<Capability, boolean>
}
