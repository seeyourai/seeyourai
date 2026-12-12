// Unread (`/unread`): a quick glance at what the agents said that this device has not seen, newest
// first, so nothing needs opening to find out. Each row is an agent's message (ui/unread-glance.ts);
// a tap opens that agent's chat, which marks it read, and "Mark all read" does the same for all. What
// counts as unread is the per-device mark Home and the menu use (chat-seen.ts), not a second one.

import { useEffect, useState } from 'react'
import { CheckCheckIcon } from 'lucide-react'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { api, type BotBrief, type ChatLine } from '../api.ts'
import { deviceKV, markSeen, onSeen, seedSeen, totalUnread, unreadByBot } from '../chat-seen.ts'
import { rowHref } from '../bot-list.ts'
import { ago, botsWithUnread, GLANCE_READ, markAllRead, unreadRows, type GlanceRow } from '../unread-glance.ts'
import { useBots } from '../useBotList.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Loading } from '../components/basics.tsx'
import { Button } from '@/components/ui/button'

/** The count of unread replies on this device, live (the sidebar row's badge). */
export function useUnreadCount(): number {
  const list = useBots()
  const [, tick] = useState(0)
  useEffect(() => onSeen(() => tick(n => n + 1)), [])
  useEffect(() => {
    const again = () => tick(n => n + 1)
    window.addEventListener('storage', again)
    return () => window.removeEventListener('storage', again)
  }, [])
  const bots = list.data?.bots
  return bots ? totalUnread(unreadByBot(bots, seedSeen(deviceKV, bots))) : 0
}

function Row({ b, r, now }: { b: BotBrief; r: GlanceRow; now: number }) {
  const id = b.remote?.bot ?? b.bot
  const name = useBotLabel(b.bot, id)
  const href = rowHref(b).href
  const inner = (
    <>
      <BotPicture bot={b.bot} picture={b.picture ?? ''} emoji={b.emoji ?? ''} size="md" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-fg">{name}</span>
          <span className="flex-none text-[12px] text-faint" title={new Date(r.ts).toLocaleString()}>{ago(r.ts, now)}</span>
        </span>
        <span className="mt-0.5 line-clamp-3 text-[14px] leading-[1.35] text-dim [overflow-wrap:anywhere]" data-testid="unread-preview">{r.preview}</span>
      </span>
    </>
  )
  const cls = 'flex min-h-14 items-start gap-3 border-t border-line-soft px-3.5 py-3 text-inherit first:border-t-0'
  return (
    <li data-testid="unread-row">
      {href
        ? <Link className={cls} to={href} onClick={() => { if (b.lastChat?.ts) markSeen(deviceKV, b.bot, b.lastChat.ts) }}>{inner}</Link>
        : <div className={cls}>{inner}</div>}
    </li>
  )
}

export function UnreadView() {
  const list = useBots()
  const [, tick] = useState(0)
  useEffect(() => onSeen(() => tick(n => n + 1)), [])
  const bots = list.data?.bots ?? []
  const seen = list.data ? seedSeen(deviceKV, bots) : {}
  const by = unreadByBot(bots, seen)
  const who = botsWithUnread(by)
  // The key names what is read: these agents, as of their newest message.
  const key = who.map(w => `${w}@${bots.find(b => b.bot === w)?.lastChat?.ts}`).join(',')
  const lines = useSharedPoll(`unread:${key}`, async () => {
    const got = await Promise.all(who.map(async w => [w, (await api.chatThread(w, THREAD, { limit: GLANCE_READ })).messages] as const))
    return Object.fromEntries(got) as Record<string, ChatLine[]>
  }, 30_000)

  if (!list.data) return <Loading />
  const count = totalUnread(by)
  const rows = unreadRows(lines.data ?? {}, seen)
  // The heading counts the messages listed (the menu's count is replies per agent, which can include one the mark already covers).
  const shown = lines.data ? rows.length : count
  const byName = new Map(bots.map(b => [b.bot, b]))
  const now = Date.now()
  return (
    <div className="mx-auto w-full max-w-[640px]" data-testid="unread">
      <div className="ph mb-2 flex items-center gap-2">
        <h1 className="flex-1">Unread{shown > 0 && <span className="unread ml-2 align-middle" data-testid="unread-count">{shown}</span>}</h1>
        {count > 0 && (
          <Button variant="outline" size="sm" className="max-desk:h-11" onClick={() => markAllRead(deviceKV, bots)} data-testid="unread-mark-all">
            <CheckCheckIcon aria-hidden /> Mark all read
          </Button>
        )}
      </div>
      {count === 0
        ? <div className="empty" data-testid="unread-empty">All caught up</div>
        : !lines.data ? <Loading />
        : (
          <ul className="botlist m-0 list-none p-0" aria-label="Unread messages">
            {rows.map(r => { const b = byName.get(r.bot); return b ? <Row key={`${r.bot}/${r.id}`} b={b} r={r} now={now} /> : null })}
          </ul>
        )}
    </div>
  )
}
