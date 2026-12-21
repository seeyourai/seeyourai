// How old an instance is, in a word (free of Node, so the dashboard's page can use it).

/** `45s`, `12m`, `3h`, `2d`. */
export const instanceAge = (i: { created: number; ended?: number }, now: number): string => {
  const s = Math.max(0, Math.round(((i.ended ?? now) - i.created) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  return s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`
}

