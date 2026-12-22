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
