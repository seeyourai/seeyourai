// "What's new (N versions)" beside an update offer: a sheet (a bottom sheet on a phone) with every
// release the update would bring, newest first, each one's notes as Markdown and a link to its page
// on GitHub. It only reads (GET /api/harness/releases) and never gets in the way of the Update button:
// if the notes cannot be had, the versions and links are still there, with a plain line saying so.

import { useEffect, useState } from 'react'
import { ExternalLinkIcon } from 'lucide-react'
import { api, type ReleaseNoteInfo } from '../api.ts'
import { whatsNewLabel } from '../update-home.ts'
import { useIsMobile } from '../hooks/use-mobile.ts'
import { Markdown } from './Markdown.tsx'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'

const dateText = (iso: string | null): string => {
  if (!iso) return ''
  const d = new Date(`${iso}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** `from` and `to` are versions (no "v"): the one this computer runs and the one it is offered. */
export function WhatsNew({ from, to }: { from: string; to: string }) {
  const [data, setData] = useState<{ releases: ReleaseNoteInfo[]; notes: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const mobile = useIsMobile()
  useEffect(() => {
    let live = true
    setData(null); setFailed(false)
    api.harnessReleases(from, to).then(d => { if (live) setData(d) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [from, to])

  const n = data ? data.releases.length : null
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="whats-new">{whatsNewLabel(n)}</Button>
      </SheetTrigger>
      <SheetContent side={mobile ? 'bottom' : 'right'} className={mobile ? 'max-h-[85dvh]' : 'sm:max-w-md'} data-testid="whats-new-sheet">
        <SheetHeader>
          <SheetTitle>What's new</SheetTitle>
          <SheetDescription>From {from} to {to}{n && n > 1 ? `: ${n} versions` : ''}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-5 space-y-5">
          {!data && !failed && <p className="muted small">Looking…</p>}
          {failed && <p className="small" data-testid="whats-new-failed">Couldn't load the notes. <a className="chat-link" href={`https://github.com/seeyourai/seeyourai/releases`} target="_blank" rel="noopener noreferrer">See the releases on GitHub</a></p>}
          {data && !data.notes && <p className="small muted" data-testid="whats-new-no-notes">Couldn't load the notes.</p>}
          {data?.releases.map(r => (
            <section key={r.version} data-testid={`release-${r.version}`}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="text-[15px] font-semibold">v{r.version}</h3>
                {r.date && <span className="tiny faint">{dateText(r.date)}</span>}
              </div>
              {r.notes ? <Markdown text={r.notes} /> : data.notes && <p className="small muted">No notes for this release.</p>}
              <a className="chat-link small inline-flex items-center gap-1 mt-1.5" href={r.url} target="_blank" rel="noopener noreferrer">
                View on GitHub<ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              </a>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}
