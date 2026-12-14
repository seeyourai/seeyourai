// What the Maintainer is called, in words only: no imports, so the dashboard's page code and the
// harness both read it (docs/MAINTAINER.md).

/** The Maintainer's username on every computer. Reserved: no other agent may have it. */
export const MAINTAINER_USERNAME = 'maintainer'

/** Why `name` is not for this agent, or null: `maintainer` belongs to the Maintainer alone. */
export const reservedUsernameError = (name: string, isMaintainer: boolean): string | null =>
  !isMaintainer && name.trim().toLowerCase() === MAINTAINER_USERNAME
    ? `'${name.trim()}' is kept for this computer's Maintainer; choose another.`
    : null

/**
 * How the dashboard names the Maintainer: `<username>@<computer>`, worked out when shown (never stored,
 * so a computer rename is followed). Without a computer name yet, just the username.
 */
export const maintainerLabel = (username: string, computer: string | null | undefined): string => {
  const c = (computer ?? '').trim()
  return c ? `${username}@${c}` : username
}

/** Does a shown name already say "maintainer"? (`maintainer`, `maintainer@demo-host`, `maintainer-2`.) Then no extra Maintainer badge is needed. */
export const nameSaysMaintainer = (shown: string): boolean => /^maintainer(?:-\d+)?(?:@|$)/i.test(shown.trim())
