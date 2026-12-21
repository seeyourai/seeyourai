import { join } from 'node:path'
import type { TrustReader } from '../adapter.ts'
import type { PreflightItem } from '../preflight-types.ts'
import { asksAtStart, trusted } from '../shared/trust-check.ts'

/** agy keeps the folders it trusts in its global settings (trustedWorkspaces); an unreadable file is not trusted. */
export function agyTrustCheck(dir: string, label: string, d: TrustReader): PreflightItem {
  const text = d.read(join(d.userHome, '.gemini', 'antigravity-cli', 'settings.json'))
  if (text === null) return asksAtStart(label)
  try {
    const list = (JSON.parse(text) as { trustedWorkspaces?: unknown }).trustedWorkspaces
    return Array.isArray(list) && list.includes(d.real(dir)) ? trusted(label) : asksAtStart(label)
  } catch { return asksAtStart(label) }
}
