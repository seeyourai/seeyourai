/** Collapse the given home directory to `~` for display. Shared with the dashboard. */
export function shortenHomePath(path: string, home: string | undefined): string {
  if (!home) return path
  return path === home ? '~' : path.startsWith(home + '/') ? `~${path.slice(home.length)}` : path
}

/** Expand `~` and `~/…` with the given home directory. */
export function expandHomePath(path: string, home: string): string {
  return path === '~' || path.startsWith('~/') ? home + path.slice(1) : path
}
