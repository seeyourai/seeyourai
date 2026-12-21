// What a device sign-in approval card in the approver agent's chat shows and does
// (components/DeviceApprovals.tsx), worked out without a DOM so a test can check it. The request's
// fields are server-observed or sanitized by the daemon (access/device-requests); the typed
// name is the device's own word and is shown as plain text, labelled. The card is drawn only from
// GET /api/devices, never from a message, so nothing a chat message says can make one.

import type { DeviceRequestInfo } from './api.ts'
import { clock } from './permission-card.ts'
import { displayText } from '../lib/core/permission-text.ts'
import { DEFAULT_DEVICE_SCOPE, SCOPE_LABELS } from '../access/view.ts'

/** How often the chat asks while it could show a card. */
export const DEVICE_POLL_MS = 10_000

/** The Allow button names the level it grants (the daemon's default for an approved device), e.g. "Allow (no terminal)". */
export function allowLabel(): string {
  return `Allow (${SCOPE_LABELS[DEFAULT_DEVICE_SCOPE].toLowerCase()})`
}

/**
 * Whether this chat should ask the daemon for requests at all. Only the approver agent's chat does,
 * and never again once the session was refused (403: it cannot read devices). `notifierBot` is
 * undefined until the first read; that first read is the one that finds out.
 */
export function shouldPollDevices(bot: string, notifierBot: string | undefined | null, known: boolean, refused: boolean): boolean {
  if (!bot || refused) return false
  return !known || notifierBot === bot
}

/** The device's name as shown: what it typed (untrusted, plain text), else what the browser says it is. */
export function deviceLabel(r: DeviceRequestInfo): string {
  return displayText(r.name.trim() || r.device)
}

/** The browser and system alone: a "<name> · " in front of it repeats the Device row. */
export function browserOnly(r: DeviceRequestInfo): string {
  const i = r.device.lastIndexOf(' · ')
  return i >= 0 ? r.device.slice(i + 3) : r.device
}

/** The rows of the card: device, browser and system, network, time. */
export function deviceCardRows(r: DeviceRequestInfo): { label: string; value: string }[] {
  const net = r.hostname ? `${r.ip} (${r.hostname})` : r.ip
  return [
    { label: 'Device', value: displayText(r.name.trim() || 'No name typed') },
    { label: 'Browser', value: displayText(browserOnly(r)) },
    { label: 'Network', value: displayText(net) },
    { label: 'Asked', value: clock(new Date(r.createdAt).toISOString()) },
    ...(r.shortSignIn ? [{ label: 'Sign-in', value: 'short (2 hours)' }] : []),
  ]
}

/** One line for a request that is no longer waiting: "Allowed Pixel phone · by you", "Denied … (too many devices)". */
export function deviceOutcomeLine(r: DeviceRequestInfo, mine: boolean): string {
  const who = mine ? 'you' : 'another window'
  const why = r.reason ? ` (${displayText(r.reason)})` : ''
  switch (r.status) {
    case 'approved':
    case 'claimed': return `Allowed ${deviceLabel(r)} · by ${who}${why}`
    case 'denied': return `Denied ${deviceLabel(r)} · by ${who}${why}`
    case 'expired': return `Sign-in request from ${deviceLabel(r)} expired`
    default: return 'Waiting'
  }
}

/** Waiting requests, newest first, for the approver agent. Another agent's chat gets none. */
export function waitingFor(bot: string, notifierBot: string | undefined, pending: readonly DeviceRequestInfo[]): DeviceRequestInfo[] {
  if (!bot || notifierBot !== bot) return []
  return pending.filter(r => r.status === 'pending').sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * The requests that left the waiting list since the last read, without our own answer: each becomes
 * a one-line outcome (answered on the Sign-in & devices page, in another window, or it expired).
 */
export function endedElsewhere(shown: ReadonlyMap<string, DeviceRequestInfo>, nowWaiting: readonly DeviceRequestInfo[], recent: readonly DeviceRequestInfo[], mine: ReadonlySet<string>): { id: string; line: string }[] {
  const out: { id: string; line: string }[] = []
  const still = new Set(nowWaiting.map(r => r.id))
  for (const [id, was] of shown) {
    if (still.has(id) || mine.has(id)) continue
    const after = recent.find(r => r.id === id)
    out.push({ id, line: deviceOutcomeLine(after ?? { ...was, status: 'expired' }, false) })
  }
  return out
}

/**
 * One decision per card: a second press on a request already being answered (or answered by us)
 * does nothing. `send` is the API call under the person's own session.
 */
export function createDecider(send: (id: string, verdict: 'allow' | 'deny', reason: string) => Promise<unknown>) {
  const inFlight = new Set<string>()
  const done = new Set<string>()
  return {
    /** 'sent' once, 'ignored' for every later press of the same card. A failure frees the card to try again. */
    async decide(id: string, verdict: 'allow' | 'deny', reason: string): Promise<'sent' | 'ignored'> {
      if (inFlight.has(id) || done.has(id)) return 'ignored'
      inFlight.add(id)
      try {
        await send(id, verdict, reason.trim())
        done.add(id)
        return 'sent'
      } finally {
        inFlight.delete(id)
      }
    },
  }
}
