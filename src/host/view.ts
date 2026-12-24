// What the Steward is called, in words only: no imports, so the dashboard's page code and the
// harness both read it (docs/STEWARD.md).

/** The Steward's username on a new install. Reserved: no other agent may have it. */
export const MAINTAINER_USERNAME = 'steward'
/** The names it was given automatically before (`maintainer`, then `host`, either with `-2`…). `migrate` swaps one for `steward`. */
export const OLD_USERNAME_RE = /^(?:host|maintainer)(?:-\d+)?$/i

/** The .env key that says what an agent is for the install. Only ensureMaintainer writes it. */
export const ROLE_KEY = 'BOT_ROLE'
export const MAINTAINER_ROLE = 'maintainer'

/** Is this declaration the Steward's? */
export const isMaintainerEnv = (raw: Readonly<Record<string, string | undefined>>): boolean =>
  (raw[ROLE_KEY] ?? '').trim().toLowerCase() === MAINTAINER_ROLE

/** Why `name` is not for this agent, or null: `steward` (and the older `host` and `maintainer`) belong to the Steward alone. */
export const reservedUsernameError = (name: string, isMaintainer: boolean): string | null =>
  !isMaintainer && [MAINTAINER_USERNAME, 'host', 'maintainer'].includes(name.trim().toLowerCase())
    ? `'${name.trim()}' is kept for this computer's Steward; choose another.`
    : null

/**
 * How the dashboard names the Steward: `<username>@<computer>`, worked out when shown (never stored,
 * so a computer rename is followed). Without a computer name yet, just the username.
 */
export const maintainerLabel = (username: string, computer: string | null | undefined): string => {
  const c = (computer ?? '').trim()
  return c ? `${username}@${c}` : username
}

/** Does a shown name already say "steward"? (`steward`, `steward@demo-mac`, `steward-2`.) Then no extra Steward badge is needed. */
export const nameSaysMaintainer = (shown: string): boolean => /^steward(?:-\d+)?(?:@|$)/i.test(shown.trim())

/** The one line that says this computer got a Steward: in the log, in the terminal and in Activity. */
export const stewardMadeText = (name: string): string =>
  `This computer now has a Steward, ${name}, that looks after it. To turn it off: Settings, Agent settings, Steward.`

/** The Steward's first message, already in its chat when the owner opens it. Fixed words: no model writes it. */
export const STEWARD_GREETING = "Hi, I'm your Steward. I look after this computer: I keep things running, help with space and settings, and can set up an agent with you. What would you like help with first?"

// ---- the owner, from the primary (docs/STEWARD.md#from-your-primary) --------------------------------

/** The primary a worker's Steward is reached from, as the worker's own connection knows it: never from a message's text. */
export interface StewardLink {
  /** The enrolled primary's Tailscale node id: one thread per primary. */
  nodeId: string
  /** The name it goes by. */
  primary: string
  /** Its owner marked this computer trusted there. */
  trusted: boolean
}
/** What the owner does from the primary. */
export type StewardAsk =
  | { kind: 'send'; text: string; replyTo?: string }
  | { kind: 'answer'; card: string; choice: number }
  | { kind: 'page'; before: string; limit: number }
export type StewardAnswer =
  | { ok: true; id?: string; messages?: object[]; hasMore?: boolean }
  | { ok: false; error: string; status: number }
/** What the primary shows: the newest messages of the owner's thread, and how the Steward is. */
export interface StewardLook {
  state: {
    /** The switch here lets this primary in. False: nothing else is told. */
    allowed: boolean
    /** There is a Steward here (else the first message makes it). */
    made: boolean
    running: boolean
    /** Tool permission prompts that wait for a tap on this computer. */
    asking?: number
  }
  messages: object[]
  /** Older messages exist. */
  more: boolean
}
/** Why the Steward's terminal cannot be opened from the primary, as the worker answers it. */
export const STEWARD_REFUSALS = ['steward_off', 'steward_untrusted', 'steward_none', 'steward_stopped', 'steward_no_terminal'] as const
export type StewardRefused = typeof STEWARD_REFUSALS[number]
/** The live session of this computer's own Steward. */
export interface StewardSession {
  /** Its tmux session, exact. */
  session: string
  /** True while it sleeps: its pane is then the watchdog's, and keys are dropped (as on its own page). */
  asleep: () => boolean
}
/** The worker's Steward, as the worker's connection uses it (src/host/owner-link.ts makes one; src/workers calls it). */
export interface StewardPort {
  /** Something cheap that changes when the thread or the switch does. */
  stamp(link: StewardLink): Promise<string>
  look(link: StewardLink): Promise<StewardLook>
  ask(link: StewardLink, what: StewardAsk): Promise<StewardAnswer>
  /** May the primary's owner have its terminal open now? Read again each time. `trusted`: what the primary's signed order says of this computer. */
  terminalAllowed(trusted: boolean): true | StewardRefused
  /** Its live session, looked up here: the primary never names one. */
  terminal(): Promise<StewardSession | StewardRefused>
}
