// A bot's Memory tab: what it is made of (the counts, skills, commands, MCP servers and channels), and a
// read-only look inside its folder. Containment is enforced on the SERVER (lib/bot/botfiles.ts), never here.
// A withheld file is listed as withheld, with the server's reason.

import { FileIcon, FolderIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, bytes, type FileEntry, type Inventory } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { Empty, ErrorBox, Loading } from './basics.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

const COUNTS = (inv: Inventory): [number, string][] => [
  [inv.counts.skills, 'skills'],
  [inv.counts.commands, 'commands'],
  [inv.counts.mcpServers + inv.counts.channels, 'mcp / channels'],
  [inv.counts.memories, 'memories'],
  [inv.counts.schedules, 'schedules'],
]

const GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3'

export function InventoryBlocks({ inv, held = 0 }: { inv: Inventory; /** Memory held for the owner (outside input): its own count, only when there is some. */ held?: number }) {
  return (
    <SectionStack>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-3" data-testid="inventory-counts">
        {(held > 0 ? [...COUNTS(inv), [held, 'held for you'] as [number, string]] : COUNTS(inv)).map(([n, k]) => (
          <Card key={k} size="sm" className="gap-0 px-4 py-3.5">
            <div className="tabular-nums text-2xl font-semibold tracking-tight">{n}</div>
            <div className="mt-0.75 text-xs text-faint">{k}</div>
          </Card>
        ))}
      </div>

      {inv.errors.length > 0 && (
        <div className="flex flex-col gap-2">
          {inv.errors.map((e, i) => <ErrorBox key={i} error={e} />)}
        </div>
      )}

      {inv.skills.length > 0 && (
        <Section title="Skills">
          <div className={GRID}>
            {inv.skills.map(s => (
              <Card key={s.path || s.name} size="sm" className="gap-1.5 px-3.5">
                <div className="flex items-center gap-2">
                  <b>{s.name}</b>
                  <Badge variant="outline">{s.source}</Badge>
                </div>
                {s.description && <div className="text-xs text-muted-foreground">{s.description}</div>}
              </Card>
            ))}
          </div>
        </Section>
      )}

      {inv.commands.length > 0 && (
        <Section title="Commands">
          {/* Chips, not cards: this is a reference list answering "what can I
              type", and the console above already surfaces each description on
              hover. Cards here would push the real inventory below the fold. */}
          <div className="flex flex-wrap gap-1.5">
            {inv.commands.map(c => (
              <Badge key={c.name} variant="outline" className="font-mono" title={c.description || c.source}>/{c.name}</Badge>
            ))}
          </div>
          {inv.note && <div className="text-xs text-faint">{inv.note}</div>}
        </Section>
      )}

      {(inv.mcpServers.length > 0 || inv.channels.length > 0) && (
        <Section title="MCP servers & channels">
          <div className={GRID}>
            {inv.mcpServers.map(m => (
              <Card key={m.name} size="sm" className="gap-1.5 px-3.5">
                <div className="flex items-center gap-2">
                  <b>{m.name}</b>
                  <Badge variant="outline">{m.transport}</Badge>
                </div>
                <div className="font-mono text-xs break-all text-faint">{m.command}</div>
                {m.envKeys.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {/* Key NAMES only. The server never reads these values, and
                        neither does this page. */}
                    {m.envKeys.map(k => <Badge variant="outline" key={k}>{k}</Badge>)}
                  </div>
                )}
              </Card>
            ))}
            {inv.channels.map(c => (
              <Card key={c.name} size="sm" className="gap-1.5 px-3.5">
                <div className="flex items-center gap-2">
                  <b>{c.name.replace(/^plugin:/, '')}</b>
                  <Badge variant="outline">{c.kind}</Badge>
                </div>
                <div className="font-mono text-xs text-faint">{c.provides}</div>
              </Card>
            ))}
          </div>
        </Section>
      )}

      {/* The server ships this caveat; surfacing it stops the list reading as
          exhaustive when account-level connectors cannot be enumerated. */}
      {inv.note && <div className="text-xs text-faint">{inv.note}</div>}
    </SectionStack>
  )
}

const ROW = 'h-auto min-h-11 w-full justify-start gap-2.5 px-2 py-1.5 font-mono text-sm font-normal text-foreground whitespace-normal'

export function FileBrowser({ bot, initialPath }: { bot: string; initialPath: string }) {
  const [path, setPath] = useState(initialPath)
  const [file, setFile] = useState<{ path: string; content: string; truncated: boolean; size: number } | null>(null)
  const [fileErr, setFileErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const listing = usePoll(() => api.files(bot, path), 0, [bot, path])

  // Keep the URL in step so a folder can be linked, bookmarked and refreshed.
  useEffect(() => {
    const url = botTabHref(bot, 'memory', path)
    if (location.pathname + location.search !== url) history.replaceState({}, '', url)
  }, [bot, path])

  const openDir = (p: string) => { setPath(p); setFile(null); setFileErr(null) }

  const openFile = async (e: FileEntry) => {
    if (e.blocked) return
    setBusy(true); setFileErr(null)
    try {
      const f = await api.file(bot, e.path)
      setFile({ path: f.path, content: f.content, truncated: f.truncated, size: f.size })
    } catch (err) {
      setFile(null)
      setFileErr(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const segs = path ? path.split('/') : []
  const crumb = 'h-auto min-h-8 rounded-sm p-0 font-mono text-xs font-normal text-muted-foreground hover:bg-transparent hover:underline'

  return (
    <Section title="Files" className="mt-5">
      <Card className="gap-2.5 p-4">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <Button type="button" variant="ghost" className={crumb} onClick={() => openDir('')}>{bot}</Button>
          {segs.map((s, i) => (
            <span key={i}>
              <span className="text-faint"> / </span>
              <Button type="button" variant="ghost" className={crumb} onClick={() => openDir(segs.slice(0, i + 1).join('/'))}>{s}</Button>
            </span>
          ))}
        </div>

        <div>
          {listing.error && <ErrorBox error={listing.error} />}
          {!listing.data && listing.loading && <Loading what="Listing" />}
          {listing.data && (
            <>
              {path && (
                <Button variant="ghost" className={ROW} onClick={() => openDir(listing.data!.parent ?? '')}>
                  <span>↩</span><span>..</span>
                </Button>
              )}
              {listing.data.entries.length === 0 && <Empty>This folder is empty.</Empty>}
              {listing.data.entries.map(e => (
                <Button
                  key={e.path}
                  data-testid="file-row"
                  variant="ghost"
                  className={`${ROW}${e.blocked ? ' cursor-not-allowed text-faint hover:bg-transparent' : ''}`}
                  aria-disabled={e.blocked ? true : undefined}
                  onClick={() => (e.kind === 'dir' ? (e.blocked ? undefined : openDir(e.path)) : openFile(e))}
                  title={e.blocked ?? e.path}
                >
                  {e.kind === 'dir' ? <FolderIcon aria-hidden className="size-4 flex-none text-dim" /> : <FileIcon aria-hidden className="size-4 flex-none text-dim" />}
                  <span className="min-w-0 break-all text-left">{e.name}</span>
                  {/* Marked, not removed: the server's reason is shown. */}
                  {e.blocked && <Badge variant="warn" className="h-auto whitespace-normal">not shown · {e.blocked}</Badge>}
                  <span className="ml-auto flex-none text-xs text-faint">{bytes(e.size)}</span>
                </Button>
              ))}
            </>
          )}
        </div>
      </Card>

      {busy && <Loading what="Reading" />}
      {fileErr && <div className="rounded-lg border border-dashed border-destructive/40 bg-destructive/5 p-3.5 text-sm text-warn">{fileErr}</div>}

      {file && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <span className="font-mono text-xs break-all text-muted-foreground">{file.path}</span>
            <span className="text-xs text-faint">
              {bytes(file.size)}{file.truncated && ' · truncated to the read cap'}
            </span>
          </div>
          <pre className="m-0 max-h-[560px] overflow-auto rounded-lg border border-border bg-muted/30 p-3.5 font-mono text-sm break-words whitespace-pre-wrap text-foreground/85">{file.content}</pre>
        </div>
      )}
    </Section>
  )
}
