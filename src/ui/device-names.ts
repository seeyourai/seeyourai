// The approved devices' current display names, by id (GET /api/devices/names), shared by every
// chat bubble on the page. A message stores its device's id; the name is looked up here when it
// is drawn, so renaming a device renames it on old messages too.
//
// null = not known (not loaded yet, or this browser may not read it): show what the message stored.

import { useSyncExternalStore } from 'react'
import { api } from './api.ts'

const REFRESH_MS = 60_000

let names: Record<string, string> | null = null
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function set(next: Record<string, string> | null) {
  names = next
  for (const l of listeners) l()
}

/** Fetch again now (the Access page calls this after a rename). */
export async function refreshDeviceNames(): Promise<void> {
  try {
    const r = await api.deviceNames()
    set(r && typeof r.names === 'object' && r.names ? r.names : {})
  } catch {
    // Keep what we had: a blip must not turn every device into "removed".
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (listeners.size === 1) {
    void refreshDeviceNames()
    timer = setInterval(() => void refreshDeviceNames(), REFRESH_MS)
  }
  return () => {
    listeners.delete(l)
    if (listeners.size === 0 && timer) { clearInterval(timer); timer = null }
  }
}

const noSubscribe = (): (() => void) => () => {}

/** `enabled` false (a member's chat, chat-caps.ts): never reads /api/devices/names; answers null. */
export function useDeviceNames(enabled = true): Record<string, string> | null {
  return useSyncExternalStore(enabled ? subscribe : noSubscribe, () => (enabled ? names : null), () => null)
}

/**
 * What to call a message's device: its current display name when the id is one of ours and still
 * approved, the stored label otherwise. `removed` = the id was ours and its device is gone.
 * The stored label is "<name> · <browser on system>" or just the browser; the browser part is kept.
 */
export function deviceDisplay(stored: string, deviceId: string | undefined, known: Record<string, string> | null): { label: string; removed: boolean } {
  if (!deviceId || deviceId.includes('@') || !known) return { label: stored, removed: false }
  const name = Object.hasOwn(known, deviceId) ? known[deviceId] : undefined
  if (!name) return { label: stored, removed: true }
  const ua = stored.includes(' · ') ? stored.slice(stored.lastIndexOf(' · ') + 3) : stored
  return { label: name === ua ? ua : `${name} · ${ua}`, removed: false }
}
