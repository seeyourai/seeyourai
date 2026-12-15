// The version of the dashboard this page came from, as the daemon reports it on /healthz (the same
// string `seeyourai --version` shows; UpdateBanner reads the same answer). One read per page load, shared.
// VersionText: a small muted release link at the end of the menu list. AboutRow: a row on the Appearance page.

import { useEffect, useState } from 'react'
import { ExternalLinkIcon } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { readOnce } from '../api.ts'
import { brand } from '../brand.ts'
import { healthVersion, versionLabel } from '../page-heal.ts'

let asked: Promise<string | null> | null = null
const askOnce = (): Promise<string | null> =>
  (asked ??= readOnce('/healthz')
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

const RELEASES = 'https://github.com/seeyourai/seeyourai/releases'

/** Where a version's release notes live: its tag page, or the releases list for a dev/test build (a +suffix or no number). */
export function releaseUrl(version: string): string {
  const v = version.replace(/^v/, '')
  return /^\d+(\.\d+)*$/.test(v) ? `${RELEASES}/tag/v${v}` : RELEASES
}

/** The last item of the left menu's list: "seeyourai v2026.12.30", a link to that release. Nothing until the version is known. */
export function VersionText({ version }: { version?: string | null }) {
  const read = useDashboardVersion()
  const v = version ?? read
  if (!v) return null
  return (
    <a
      href={releaseUrl(v)} target="_blank" rel="noopener noreferrer" title="Open this release on GitHub"
      className="flex items-center gap-3 rounded-md p-2 text-xs text-faint no-underline hover:text-[var(--info)] hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-ring group-data-[collapsible=icon]:hidden"
      data-testid="menu-version"
    >
      <span aria-hidden className="flex w-10 flex-none justify-center"><ExternalLinkIcon className="size-3" /></span>
      <span>seeyourai {versionLabel(v)}</span>
    </a>
  )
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
          <ItemDescription className="line-clamp-none text-sm">The version of {brand().name} this dashboard is running.</ItemDescription>
        </ItemContent>
        <span className="text-sm text-dim select-text" data-testid="about-version">{v ? versionLabel(v) : '…'}</span>
      </Item>
    </Card>
  )
}
