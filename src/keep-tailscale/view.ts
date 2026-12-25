// "Keep Tailscale connected": its three values and their words, for the page, the command and the wire. No files, no processes.

export const KEEP_TAILSCALE = ['always', 'after-restart', 'off'] as const
export type KeepTailscale = (typeof KEEP_TAILSCALE)[number]

export const KEEP_TITLE = 'Keep Tailscale connected'

export const KEEP_LABEL: Record<KeepTailscale, string> = { always: 'Always', 'after-restart': 'After a restart', off: 'Off' }

/** The line under the choice: what it does now, and how to keep Tailscale off. */
export const KEEP_HINT: Record<KeepTailscale, string> = {
  always: 'Reconnects Tailscale within about a minute whenever it is switched off. To keep it off, choose Off here.',
  'after-restart': 'Reconnects Tailscale if it comes back switched off after a restart. If you switch it off yourself, it stays off.',
  off: 'Leaves Tailscale as it is. Choosing this disconnects nothing.',
}
/** The same, while nobody has chosen and the computer has not been seen long enough to tell. */
export const KEEP_UNDECIDED = 'Not chosen yet: it is set within minutes from whether Tailscale is connected here. Or choose now.'

export const isKeepTailscale = (v: unknown): v is KeepTailscale => (KEEP_TAILSCALE as readonly unknown[]).includes(v)

/** The words a person may type: `always`, `after-restart` (also "after a restart"), `off`. Null for anything else. */
export function keepFromWords(words: readonly string[]): KeepTailscale | null {
  const w = words.join(' ').trim().toLowerCase().replace(/[\s_-]+/g, '-').replace(/^after-a-restart$/, 'after-restart')
  return isKeepTailscale(w) ? w : null
}

/** Why Tailscale could not be reconnected. */
export type KeepTrouble = 'not-connected' | 'refused' | 'no-permission' | 'no-account' | 'signed-out'
export const isKeepTrouble = (v: unknown): v is KeepTrouble => typeof v === 'string' && Object.hasOwn(TROUBLE, v)

/** The last time it had to act. */
export interface KeepAct { at: number; ok: boolean; why?: KeepTrouble }

/** What the page and the command show. `setting` is null while it is not decided. */
export interface KeepTailscaleStatus {
  /** Tailscale is on this computer. */
  here: boolean
  setting: KeepTailscale | null
  /** Null: it does not answer, or it is not here. */
  connected: boolean | null
  last: KeepAct | null
}

const TROUBLE: Record<KeepTrouble, string> = {
  'not-connected': 'it was switched on but did not connect',
  refused: 'Tailscale refused',
  'no-permission': 'seeyourai may not change Tailscale here',
  'no-account': 'Tailscale does not say which account it uses',
  'signed-out': 'Tailscale is signed out',
}
export const troubleWords = (why: KeepTrouble | undefined): string => TROUBLE[why ?? 'not-connected']

/** The one line in the activity feed. */
export const RECONNECTED = 'Tailscale was switched off on this computer: reconnected it'

/** What the owner is told, once, when it cannot be reconnected: what is wrong and what to do. */
export function troubleMessage(computer: string, why: KeepTrouble, platform: string): string {
  const reach = 'Until it is, your phone and your other computers cannot reach it over Tailscale.'
  const open = platform === 'darwin' ? 'open Tailscale there and choose Connect' : 'run there: sudo tailscale up'
  switch (why) {
    case 'signed-out': return `Tailscale on ${computer} is signed out, so it is not connected. ${reach} To sign in again, ${platform === 'darwin' ? 'open Tailscale there' : 'run there: sudo tailscale up'}.`
    case 'no-permission': return `Tailscale on ${computer} is switched off, and seeyourai may not switch it on. ${reach} ${platform === 'darwin' ? 'Open Tailscale there and choose Connect.' : 'Run there: sudo tailscale up. To let seeyourai do it from now on, also run there once, as the user seeyourai runs as: sudo tailscale set --operator=$USER'}`
    case 'no-account': return `Tailscale on ${computer} is switched off. It does not say which account it uses, and switching it on could reset its settings, so seeyourai left it. ${reach} To connect it, ${open}.`
    case 'refused': return `Tailscale on ${computer} is switched off, and it refused to be switched on. ${reach} To connect it, ${open}.`
    case 'not-connected': return `Tailscale on ${computer} was switched off. It was switched on again, but it has not connected. ${reach} Check its internet connection, then ${open}.`
  }
}
export const backMessage = (computer: string): string => `Tailscale on ${computer} is connected again.`
