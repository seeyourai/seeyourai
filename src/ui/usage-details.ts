// The Usage page's "Details" fold: whether it starts open, how the choice is remembered, and which
// of its sections have nothing to show. Pure, so the rules are tested without a browser.

// Structural types, so the server's typecheck does not pull the browser code in through this file.
type Rows = readonly unknown[]
interface Report { agents?: Rows; sessions?: Rows; kinds?: Rows; groups: Rows; outliers: Rows; unattributed: { costUsd: number } }

export interface DetailsStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

export const DETAILS_KEY = 'sya:usage-details'

/** The browser's local storage, or none where it will not be given. */
export function localDetailsStore(): DetailsStore | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Open if the browser remembers it open, closed if it remembers closed; otherwise open on a wide screen and closed on a phone. */
export function detailsOpen(store: DetailsStore | null | undefined, wide: boolean): boolean {
  try {
    const v = store?.getItem(DETAILS_KEY)
    if (v === '1') return true
    if (v === '0') return false
  } catch { /* unreadable: use the width */ }
  return wide
}

/** Remembers the choice; losing it is harmless. */
export function rememberDetails(store: DetailsStore | null | undefined, open: boolean): void {
  try { store?.setItem(DETAILS_KEY, open ? '1' : '0') } catch { /* not remembered */ }
}

/** Per agent: nothing costed. */
export const whereEmpty = (r: Report): boolean => (r.agents ?? []).length === 0
export const sessionsEmpty = (r: Report): boolean => (r.sessions ?? []).length === 0
export const kindsEmpty = (r: Report): boolean => (r.kinds ?? []).length === 0
/** No job or clone reported usage. */
export const jobsEmpty = (r: { computers: Rows }): boolean => r.computers.length === 0
/** Cost per card: no group in either table, no outlier and nothing on no card. */
export const cardsEmpty = (byLabel: Report, byAgent: Report): boolean =>
  byLabel.groups.length === 0 && byAgent.groups.length === 0 && byLabel.outliers.length === 0 && !(byLabel.unattributed.costUsd > 0)
