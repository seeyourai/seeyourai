// What the Host is called, in words only: no imports, so the dashboard's page code and the
// harness both read it (docs/HOST.md).

/** The Host's username on a new install. Reserved: no other agent may have it. */
export const MAINTAINER_USERNAME = 'host'
/** The name every Host had before the rename. An install keeps it; it stays reserved. */
export const OLD_MAINTAINER_USERNAME = 'maintainer'

/** Why `name` is not for this agent, or null: `host` (and the older `maintainer`) belong to the Host alone. */
export const reservedUsernameError = (name: string, isMaintainer: boolean): string | null =>
  !isMaintainer && [MAINTAINER_USERNAME, OLD_MAINTAINER_USERNAME].includes(name.trim().toLowerCase())
    ? `'${name.trim()}' is kept for this computer's Host; choose another.`
    : null

/**
 * How the dashboard names the Host: `<username>@<computer>`, worked out when shown (never stored,
 * so a computer rename is followed). Without a computer name yet, just the username.
 */
export const maintainerLabel = (username: string, computer: string | null | undefined): string => {
  const c = (computer ?? '').trim()
  return c ? `${username}@${c}` : username
}

/** Does a shown name already say "host"? (`host`, `host@demo-mac`, `maintainer`, `host-2`.) Then no extra Host badge is needed. */
export const nameSaysMaintainer = (shown: string): boolean => /^(?:host|maintainer)(?:-\d+)?(?:@|$)/i.test(shown.trim())
