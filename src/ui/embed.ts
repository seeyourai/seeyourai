// Embed mode: a dashboard page drawn with no chrome of its own (no sidebar, top bar, tab bar or
// footer), for the frame the agent canvas puts a `view` in (canvas/CanvasPane.tsx). It is on when
// the address has `embed=1`, and stays on as the page is moved around inside the frame.

/** Whether an address's query turns embed mode on. */
export const isEmbed = (search: string): boolean => new URLSearchParams(search.startsWith('?') ? search : `?${search}`).get('embed') === '1'

/** `url` with embed mode carried over from `current` (the address now), if it is on there and `url` does not say. */
export function keepEmbed(url: string, current: string): string {
  if (!isEmbed(current)) return url
  const h = url.indexOf('#')
  const hash = h < 0 ? '' : url.slice(h)
  const rest = h < 0 ? url : url.slice(0, h)
  const q = rest.indexOf('?')
  const path = q < 0 ? rest : rest.slice(0, q)
  const query = q < 0 ? '' : rest.slice(q + 1)
  if (new URLSearchParams(query).has('embed')) return url
  return `${path}?${query ? `${query}&` : ''}embed=1${hash}`
}
