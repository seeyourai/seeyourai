// The version of the dashboard this page came from, as the daemon reports it on /healthz (the same
// string `seeyourai --version` shows; UpdateBanner reads the same answer). One read per page load, shared.
// VersionText: small muted text at the foot of the menu. AboutRow: a row on the Appearance page.

import { useEffect, useState } from 'react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { healthVersion, versionLabel } from '../page-heal.ts'

let asked: Promise<string | null> | null = null
const askOnce = (): Promise<string | null> =>
  (asked ??= fetch('/healthz', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(healthVersion, () => null)
    .then(v => { if (!v) asked = null; return v }))

/** The running version, or null until it is known (or when the daemon names none). */
export function useDashboardVersion(): string | null {
  const [v, setV] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void askOnce().then(x => { if (live) setV(x) })
    return () => { live = false }
  }, [])
  return v
}

/** The foot of the left menu. Nothing until the version is known. */
export function VersionText({ version }: { version?: string | null }) {
  const read = useDashboardVersion()
  const v = version ?? read
  if (!v) return null
  return <p className="m-0 px-3 py-2 text-[11.5px] text-faint select-text group-data-[collapsible=icon]:hidden" data-testid="menu-version">{versionLabel(v)}</p>
}

export function AboutRow({ version }: { version?: string | null }) {
  const read = useDashboardVersion()
  const v = version ?? read
  return (
    <Card className="gap-0 py-0" data-testid="about-row">
      <Item className="rounded-none px-4 py-2.5">
        <ItemMedia className="w-6 translate-y-0! self-center! text-lg" aria-hidden>ℹ️</ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-normal">About</ItemTitle>
          <ItemDescription className="line-clamp-none text-[12.5px]">The version of See Your AI this dashboard is running.</ItemDescription>
        </ItemContent>
        <span className="text-sm text-dim select-text" data-testid="about-version">{v ? versionLabel(v) : '…'}</span>
      </Item>
    </Card>
  )
}
