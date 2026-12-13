// Shared media, files, and links from a chat's loaded messages, newest first, in a slide-over
// sheet with three tabs (Media grid / Files list / Links list). Tapping a picture or video opens
// MediaViewer; tapping a file downloads it; tapping a link opens it; every item has "Show in chat"
// which closes the sheet and scrolls to that message in the thread.

import { useEffect, useMemo, useState } from 'react'
import { GlobeIcon, ImagesIcon, MessageSquareIcon, PlayIcon } from 'lucide-react'
import type { ChatLine } from '../api.ts'
import { attachmentDownloadUrl, extLabel, fileIcon, safeDownloadName } from '../chat-files.ts'
import { dayLabel, type MoreState } from '../chat-history.ts'
import { extractShared } from '../chat-shared.ts'
import { bytes, clock } from '../format.ts'
import { MediaViewer } from './MediaViewer.tsx'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/** The open/closed state of a bot's Shared sheet, held by the page so the header button and Chat tab share it. */
export function useBotChatShared(bot: string) {
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [bot])
  return { open, openIt: () => setOpen(true), close: () => setOpen(false), setOpen }
}
export type BotChatShared = ReturnType<typeof useBotChatShared>

/** The Shared button in the chat header (beside search and the channel filter). */
export function ChatSharedButton({ bot, shared }: { bot: string; shared: BotChatShared }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg" className="text-muted-foreground hover:text-foreground"
      aria-label={shared.open ? 'Close shared media' : `Shared in ${bot}'s chat`} aria-pressed={shared.open}
      data-testid="chat-shared-button"
      onClick={() => (shared.open ? shared.close() : shared.openIt())}>
      <ImagesIcon aria-hidden="true" />
    </Button>
  )
}

function formatWhen(ts: string, now: Date): string {
  const day = dayLabel(ts, now)
  const time = clock(ts)
  if (!day) return ''
  return time && time !== 'Invalid Date' ? `${day}, ${time}` : day
}

export function ChatSharedSheet({
  bot,
  lines,
  open,
  onOpenChange,
  onJump,
  more,
  loadingEarlier,
  onLoadEarlier,
}: {
  bot: string
  lines: readonly ChatLine[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onJump: (lineId: string) => void
  more: MoreState
  loadingEarlier: boolean
  onLoadEarlier: () => void
}) {
  const [tab, setTab] = useState<'media' | 'files' | 'links'>('media')
  const [viewingUrl, setViewingUrl] = useState<string | null>(null)
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    setViewingUrl(null)
    setBroken(new Set())
  }, [bot])

  const shared = useMemo(() => extractShared(bot, lines, broken), [bot, lines, broken])
  const viewIndex = viewingUrl ? shared.media.findIndex(m => m.url === viewingUrl) : -1
  const viewing = viewIndex >= 0
  const markBroken = (url: string) => setBroken(prev => (prev.has(url) ? prev : new Set([...prev, url])))
  const now = new Date()

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange} modal={!viewing}>
        <SheetContent
          side="right"
          className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:max-w-none sm:data-[side=right]:max-w-md"
          data-testid="chat-shared-sheet"
          onEscapeKeyDown={e => { if (viewing) e.preventDefault() }}
          onPointerDownOutside={e => { if (viewing) e.preventDefault() }}
        >
          <SheetHeader className="border-b border-border px-4 py-3 pr-12">
            <SheetTitle className="text-base">Shared</SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Photos, videos, files and links from loaded messages
            </SheetDescription>
          </SheetHeader>
          <Tabs value={tab} onValueChange={v => setTab(v as 'media' | 'files' | 'links')} className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList variant="line" className="w-full justify-start border-b border-border px-3 pt-1">
              <TabsTrigger value="media" className="flex-none px-3 py-2 text-sm after:bg-brand" data-testid="shared-tab-media">
                Media{shared.media.length > 0 ? ` (${shared.media.length})` : ''}
              </TabsTrigger>
              <TabsTrigger value="files" className="flex-none px-3 py-2 text-sm after:bg-brand" data-testid="shared-tab-files">
                Files{shared.files.length > 0 ? ` (${shared.files.length})` : ''}
              </TabsTrigger>
              <TabsTrigger value="links" className="flex-none px-3 py-2 text-sm after:bg-brand" data-testid="shared-tab-links">
                Links{shared.links.length > 0 ? ` (${shared.links.length})` : ''}
              </TabsTrigger>
            </TabsList>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <TabsContent value="media" className="mt-0">
                {shared.media.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">No photos or videos in this chat yet.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5" data-testid="shared-media-grid">
                    {shared.media.map(m => {
                      const label = m.label ?? m.name
                      return (
                        <div key={`${m.lineId}:${m.url}`} className="relative aspect-square overflow-hidden rounded-ctl bg-surface">
                          <button type="button" className="block size-full cursor-pointer border-0 bg-transparent p-0"
                            aria-label={`Open ${label}`} data-testid="shared-media-tile"
                            onClick={() => setViewingUrl(m.url)}>
                            {m.kind === 'video' ? (
                              <>
                                <video src={m.url} muted playsInline preload="metadata" className="size-full object-cover"
                                  onError={() => markBroken(m.url)} />
                                <span className="pointer-events-none absolute top-1.5 left-1.5 inline-flex size-6 items-center justify-center rounded-full bg-[#000]/60 text-[#fff]">
                                  <PlayIcon className="size-3.5 fill-current" aria-hidden="true" />
                                </span>
                              </>
                            ) : (
                              <img src={m.url} alt={label} loading="lazy" className="size-full object-cover"
                                onError={() => markBroken(m.url)} />
                            )}
                          </button>
                          <button type="button"
                            className="absolute right-1.5 bottom-1.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-[#000]/60 text-[#fff] hover:bg-[#000]/80"
                            aria-label="Show in chat" title="Show in chat" data-testid="shared-show-in-chat"
                            onClick={() => onJump(m.lineId)}>
                            <MessageSquareIcon className="size-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>
              <TabsContent value="files" className="mt-0">
                {shared.files.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">No files in this chat yet.</p>
                ) : (
                  <div className="flex flex-col divide-y divide-border" data-testid="shared-files-list">
                    {shared.files.map(f => {
                      const displayName = f.label ?? f.name
                      const sizeText = f.size !== undefined ? bytes(f.size) : extLabel(displayName)
                      const dateText = formatWhen(f.ts, now)
                      return (
                        <div key={`${f.lineId}:${f.url}`} className="flex items-center justify-between gap-2 py-2.5">
                          <a href={attachmentDownloadUrl(f.url, f.label)} download={safeDownloadName(displayName, f.name)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-inherit no-underline hover:opacity-85">
                            <span className="shrink-0 text-xl leading-none" aria-hidden="true">{fileIcon(displayName)}</span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-foreground">{displayName}</div>
                              <div className="truncate text-xs text-muted-foreground">
                                {[sizeText, dateText].filter(Boolean).join(' · ')}
                              </div>
                            </div>
                          </a>
                          <Button type="button" variant="ghost" size="sm"
                            className="h-8 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => onJump(f.lineId)} data-testid="shared-show-in-chat">
                            Show in chat
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>
              <TabsContent value="links" className="mt-0">
                {shared.links.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">No links in this chat yet.</p>
                ) : (
                  <div className="flex flex-col divide-y divide-border" data-testid="shared-links-list">
                    {shared.links.map(l => {
                      const dateText = formatWhen(l.ts, now)
                      return (
                        <div key={`${l.lineId}:${l.href}`} className="flex items-start justify-between gap-2 py-2.5">
                          <a href={l.href} target="_blank" rel="noopener noreferrer"
                            className="min-w-0 flex-1 text-inherit no-underline hover:opacity-85">
                            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                              <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span className="truncate">{l.host}</span>
                            </div>
                            <div className="truncate text-xs text-primary">{l.href}</div>
                            {l.snippet && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{l.snippet}</div>}
                            {dateText && <div className="mt-0.5 text-[11px] text-faint">{dateText}</div>}
                          </a>
                          <Button type="button" variant="ghost" size="sm"
                            className="mt-0.5 h-8 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => onJump(l.lineId)} data-testid="shared-show-in-chat">
                            Show in chat
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>
              {more === 'more' && (
                <div className="mt-3 flex justify-center border-t border-border pt-3">
                  <Button type="button" variant="outline" size="sm" disabled={loadingEarlier} onClick={() => void onLoadEarlier()}>
                    {loadingEarlier ? 'Loading…' : 'Load older messages'}
                  </Button>
                </div>
              )}
            </div>
          </Tabs>
        </SheetContent>
      </Sheet>
      <MediaViewer
        items={shared.media}
        index={viewing ? viewIndex : null}
        onIndex={i => setViewingUrl(shared.media[i]?.url ?? null)}
        onClose={() => setViewingUrl(null)}
      />
    </>
  )
}
