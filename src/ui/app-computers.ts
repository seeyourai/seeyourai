// "Computers" in the menu, only inside the See Your AI Android app (capability `computers`, version 1).
// The app keeps a list of saved computers; `app.computers {}` opens its switcher over the page and the
// person picks there. Everywhere else (a browser, an older app) there is no such row.

/** The least `capabilities.computers` that has `app.computers`. */
export const COMPUTERS_CAPABILITY = 1

/** The row's text. */
export const COMPUTERS_LABEL = 'Switch computer'
export const COMPUTERS_HINT = 'Open another computer saved in the app'

/** What the menu does for the Computers row, or null when this page is not in an app that has it. */
export function computersAction(w: object): (() => void) | null {
  const b = (w as { seeyourai?: unknown }).seeyourai as { capabilities?: Record<string, unknown>; call?: unknown } | undefined
  if (!b || typeof b !== 'object' || typeof b.call !== 'function') return null
  const cap = b.capabilities?.computers
  if (typeof cap !== 'number' || cap < COMPUTERS_CAPABILITY) return null
  const call = b.call as (name: string, args?: unknown) => Promise<unknown>
  return () => { void Promise.resolve(call.call(b, 'app.computers')).catch(() => {}) }
}
