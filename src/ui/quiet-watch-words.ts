// The words under "Tell me if it goes quiet" on a computer's page (components/QuietWatchSwitch.tsx). Pure, so tests compile it.
// The switch is kept on, and belongs to, the computer whose dashboard this is (the one that watches): the words say so.

export interface QuietWatchInfo {
  /** The names this computer watches. */
  watching: string[]
  /** Minutes of silence before it tells you. */
  afterMin: number
  /** This computer's own name, when it knows it. */
  self: string | null
  /** How this computer can reach the owner (commands/owner-notice-send.ts ownerReach). */
  reach: { telegram: boolean; pushDevices: number; problem?: string }
}

const devices = (n: number) => `${n} Owner device${n === 1 ? '' : 's'}`

/** What the switch row says about `name`, and, when this computer cannot reach the owner, why. */
export function quietWatchWords(name: string, info: QuietWatchInfo): { text: string; cannot: string | null } {
  const self = info.self ?? 'This computer'
  const by = [info.reach.telegram ? 'Telegram' : null, info.reach.pushDevices > 0 ? `a notification (${devices(info.reach.pushDevices)})` : null].filter(Boolean).join(' and ')
  const text = `if ${name} doesn't answer for ${info.afterMin} minutes, ${self} sends you one message${by ? ` by ${by}` : ''}, and one when it is back. ` +
    `Only for a computer that is always on: a laptop that sleeps would set it off. This switch is ${self}'s own.`
  const cannot = info.reach.telegram || info.reach.pushDevices > 0 ? null
    : `${self} cannot send you a message yet: ${info.reach.problem ?? 'it has no way to reach you'}. Set up Telegram alerts here, or turn on notifications on this dashboard.`
  return { text, cannot }
}
