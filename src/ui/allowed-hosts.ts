// The install-wide list of hosts a job may reach: the list after an add or a remove. The server validates
// (special-use and rebinding names, the cap) and its reason is what the page shows, so nothing is checked twice here.

/** The host as typed, made plain: lowercase, no spaces. */
export const typedHost = (s: string): string => s.trim().toLowerCase()

/** The list with `host` added (once). */
export const withHost = (hosts: readonly string[], host: string): string[] => {
  const h = typedHost(host)
  return h === '' || hosts.includes(h) ? [...hosts] : [...hosts, h]
}

/** The list without `host`. */
export const withoutHost = (hosts: readonly string[], host: string): string[] => hosts.filter(h => h !== host)
