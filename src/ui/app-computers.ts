// "Computers" in the menu, only inside the See Your AI Android app (capability `computers`, version 1).
// The app keeps a list of saved computers. Everywhere else (a browser) there is no such row. With `computers`
// 2 the page draws the list itself (ComputersSheet.tsx) and the app does every change (`computers.*`, Bridge.kt;
// it asks the person itself before adding or removing); an older app (1) opens its own switcher: `app.computers {}`.

/** The least `capabilities.computers` that has `app.computers`. */
export const COMPUTERS_CAPABILITY = 1

/** The least `capabilities.computers` where the page draws the list (the `computers.*` calls). */
export const COMPUTERS_SHEET_CAPABILITY = 2

/** The row's text. */
export const COMPUTERS_LABEL = 'Switch computer'

/** One saved computer, as the app reports it. */
export interface AppComputer { id: string; name: string; url: string; current: boolean; encrypted: boolean }
export interface AppComputers { current: string | null; max: number; computers: AppComputer[] }

type Bridge = { capabilities?: Record<string, unknown>; call?: unknown }
const bridgeOf = (w: object): { b: Bridge; cap: number } | null => {
  const b = (w as { seeyourai?: unknown }).seeyourai as Bridge | undefined
  if (!b || typeof b !== 'object' || typeof b.call !== 'function') return null
  const cap = b.capabilities?.computers
  return typeof cap === 'number' && cap >= COMPUTERS_CAPABILITY ? { b, cap } : null
}

/** The app's calls for the Computers sheet, or null in a browser or an app too old to have them. Each resolves the list as it is after. */
export function computersApi(w: object) {
  const h = bridgeOf(w)
  if (!h || h.cap < COMPUTERS_SHEET_CAPABILITY) return null
  const call = (name: string, args?: unknown) => (h.b.call as (n: string, a?: unknown) => Promise<unknown>).call(h.b, name, args) as Promise<AppComputers>
  return {
    list: () => call('computers.list', {}),
    switchTo: (id: string) => call('computers.switch', { id }),
    /** The app asks the person for the name on its own dialog, starting at `name`. */
    rename: (id: string, name: string) => call('computers.rename', { id, name }),
    move: (id: string, by: -1 | 1) => call('computers.move', { id, by }),
    /** The app opens its own add screen; the page never hands over an address. */
    add: () => call('computers.add', {}) as Promise<AppComputers | { opened: true }>,
    /** The app asks the person first; rejects with code "declined" when they say no. */
    remove: (id: string) => call('computers.remove', { id }),
  }
}

/** The sheet's open state, shared by the menu row that opens it and the sheet itself. */
let sheetOpen = false
const listeners = new Set<() => void>()
export const computersSheetOpen = () => sheetOpen
export const watchComputersSheet = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export function setComputersSheet(open: boolean) { sheetOpen = open; listeners.forEach(f => f()) }

/** What the menu does for the Computers row, or null when this page is not in an app that has it. */
export function computersAction(w: object): (() => void) | null {
  const h = bridgeOf(w)
  if (!h) return null
  if (h.cap >= COMPUTERS_SHEET_CAPABILITY) return () => { setComputersSheet(true) }
  const call = h.b.call as (name: string, args?: unknown) => Promise<unknown>
  return () => { void Promise.resolve(call.call(h.b, 'app.computers')).catch(() => {}) }
}
