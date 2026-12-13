// Approved devices: one record each in auth.json (`devices`), with an id the server makes up at
// random when the device is approved. That id is what a message's `device_id` says.
//
// - Made here only (newDeviceId), from 128 random bits: never from anything the device sends
//   (no User-Agent, address or fingerprint), so it cannot be guessed or claimed.
// - Kept when the device is renamed: the name is a separate field.
// - An identifier, not a credential: no sign-in path reads it, so knowing it lets nobody in.
// - Removing the device removes the record, and from then on its messages carry no id.
//
// Today device approval (lib/access/device-requests) creates the record. A later pairing flow
// creates it the same way, with addDevice and newDeviceId; nothing else issues ids.

import { updateAuth, type AuthState, type DeviceRecord, type SessionRecord } from './auth-store.ts'
import { DEVICE_ID_RE } from '../channels/sender.ts'

const B32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A fresh device id: "dev_" and 26 base32 characters, 128 random bits. THE generator: nothing else makes one. */
export function newDeviceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(acc >>> (bits - 5)) & 31]
      bits -= 5
    }
    acc &= (1 << bits) - 1
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31]
  return `dev_${out}`
}

export const isDeviceId = (v: unknown): v is string => typeof v === 'string' && DEVICE_ID_RE.test(v)

export const DEVICE_NAME_MAX = 40

/**
 * A display name the owner typed, or the device called itself: letters, digits, spaces and a few
 * marks, at most 40. It goes into the bot's envelope and the chat, so nothing else gets through.
 * Empty = not a usable name.
 */
export function cleanDeviceName(v: unknown): string {
  if (typeof v !== 'string' || v.length > 200) return ''
  return v.normalize('NFKC').replace(/[^\p{L}\p{N} '.()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, DEVICE_NAME_MAX).trim()
}

/** The name a new record starts with: what the device called itself, else its browser and system. */
export const defaultDeviceName = (name: string | undefined, device: string | undefined) => cleanDeviceName(name) || cleanDeviceName(device) || 'Device'

/** Every approved device's current display name, by id: what a page needs to show a message's device. */
export function deviceNames(s: AuthState): Record<string, string> {
  return Object.fromEntries(Object.values(s.devices ?? {}).map(d => [d.id, d.name]))
}

/** The state with this device added. Pure: for use inside updateAuth / createSession's `also`. */
export function addDevice(s: AuthState, rec: DeviceRecord): AuthState {
  return { ...s, devices: { ...s.devices, [rec.id]: rec } }
}

/** The device a session belongs to, only while its record is still there. */
export function deviceOf(s: AuthState, session: SessionRecord): DeviceRecord | undefined {
  const id = session.deviceId
  return id && Object.hasOwn(s.devices ?? {}, id) ? s.devices[id] : undefined
}

/** The name an approved device was given, from sessions minted before it was kept as a field. */
export const labelName = (label: string) => /^"(.{1,60}?)" — /.exec(label)?.[1]

/**
 * A device session approved before devices had records gets one now, the first time it is
 * used: a new random id, as at approval. A session that has an id whose record is gone (the
 * device was removed) does NOT get a new one. Returns the id, or undefined.
 */
export async function ensureDeviceFor(dir: string, sessionKey: string, now = Date.now()): Promise<string | undefined> {
  let id: string | undefined
  await updateAuth(dir, s => {
    const rec = Object.hasOwn(s.sessions, sessionKey) ? s.sessions[sessionKey] : undefined
    if (!rec || rec.kind !== 'device') return null
    if (rec.deviceId) {
      id = deviceOf(s, rec)?.id
      return null
    }
    id = newDeviceId()
    const next = addDevice(s, { id, name: defaultDeviceName(rec.name ?? labelName(rec.label), rec.device), device: rec.device ?? '', createdAt: now })
    return { ...next, sessions: { ...next.sessions, [sessionKey]: { ...rec, deviceId: id } } }
  })
  return id
}

/** Rename a device: the id stays. Returns whether there was one. The name must already be clean (cleanDeviceName). */
export async function renameDevice(dir: string, id: string, name: string): Promise<boolean> {
  let found = false
  if (!isDeviceId(id) || !name || cleanDeviceName(name) !== name) return false
  await updateAuth(dir, s => {
    found = Object.hasOwn(s.devices ?? {}, id)
    return found ? { ...s, devices: { ...s.devices, [id]: { ...s.devices[id]!, name } } } : null
  })
  return found
}

/** Remove a device: its record and every session it has. Returns how many sessions ended. */
export async function removeDevice(dir: string, id: string): Promise<number> {
  let ended = 0
  await updateAuth(dir, s => {
    const keep = Object.entries(s.sessions).filter(([, v]) => v.deviceId !== id)
    const keepPerson = Object.entries(s.personSessions ?? {}).filter(([, v]) => v.deviceId !== id)
    ended = Object.keys(s.sessions).length - keep.length + Object.keys(s.personSessions ?? {}).length - keepPerson.length
    if (!ended && !Object.hasOwn(s.devices ?? {}, id)) return null
    const { [id]: _, ...devices } = s.devices ?? {}
    return { ...s, sessions: Object.fromEntries(keep), ...(s.personSessions ? { personSessions: Object.fromEntries(keepPerson) } : {}), devices }
  })
  return ended
}
