// Recent (`/unread`): a quick glance at what the agents said lately, newest first, so nothing needs
// opening to find out. Unread ones are marked; read ones stay listed, quieter; "Unread only" narrows it. Each row is an agent's message (ui/unread-glance.ts);
// a tap opens that agent's chat, which marks it read, and "Mark all read" does the same for all. What
// counts as unread is the mark Home and the menu use (chat-seen.ts), not a second one.

import { useEffect, useState } from 'react'
import { CheckCheckIcon } from 'lucide-react'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { api, type BotBrief, type ChatLine, type InstanceBrief } from '../api.ts'
import { cloneKey, deviceKV, markSeen, onSeen, seedSeen, totalUnread, unreadByBot, unreadByClone, withClones } from '../chat-seen.ts'
import { readReport } from '../useReadReport.ts'
import { cloneHref, isCloneDiagnostic, cloneTitle } from '../../instances/view.ts'
import { cloneSpeaker } from '../clones.ts'
import { rowHref } from '../bot-list.ts'
import { ago, allReadMarks, botsWithRecent, botsWithUnread, GLANCE_PAGE, GLANCE_READ, markAllRead, readUnreadOnly, recentRows, RECENT_DAYS, writeUnreadOnly, type GlanceRow } from '../unread-glance.ts'
import { useBots } from '../useBotList.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useAllClones } from '../useClones.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Loading } from '../components/basics.tsx'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'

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
  const clones = useAllClones()
  const bots = list.data?.bots
  if (!bots) return 0
  const seen = seedSeen(deviceKV, bots)
  return totalUnread(unreadByBot(bots, seen)) + totalUnread(unreadByClone(clones.data?.instances ?? [], seen))
}

function Row({ b, r, now, clone }: { b: BotBrief; r: GlanceRow; now: number; clone?: InstanceBrief }) {
  const id = b.remote?.bot ?? b.bot
  const agentName = useBotLabel(b.bot, id)
  // A clone's row says what it is: "clone i-063d of helperbot", with its title under the name.
  const name = clone ? cloneSpeaker(clone) : agentName
  const markKey = clone ? cloneKey(clone.agent, clone.id) : b.bot
  const lastTs = clone ? clone.lastChat?.ts : b.lastChat?.ts
  const href = clone ? cloneHref(clone.agent, clone.id) : rowHref(b).href
  const inner = (
    <>
      <BotPicture bot={b.bot} picture={b.picture ?? ''} emoji={b.emoji ?? ''} size="md" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          {r.unread && <span aria-label="unread" className="size-2 flex-none self-center rounded-full bg-brand" data-testid="unread-dot" />}
          <span className={`min-w-0 flex-1 truncate text-base text-fg ${r.unread ? 'font-semibold' : 'font-normal'}`}>{name}</span>
          <span className="flex-none text-xs text-faint" title={new Date(r.ts).toLocaleString()}>{ago(r.ts, now)}</span>
        </span>
        {clone && <span className="block truncate text-sm text-faint" data-testid="unread-clone-title">{cloneTitle(clone)}</span>}
        <span className="mt-0.5 line-clamp-3 text-base leading-[1.35] text-dim [overflow-wrap:anywhere]" data-testid="unread-preview">{r.preview}</span>
      </span>
    </>
  )
  const cls = 'flex min-h-14 items-start gap-3 border-t border-line-soft px-3.5 py-3 text-inherit first:border-t-0'
  return (
    <li data-testid="unread-row" data-clone={clone?.id} data-unread={r.unread ? '1' : '0'} className={r.unread ? '' : 'opacity-70'}>
      {href
        ? <Link className={cls} to={href} onClick={() => { if (lastTs) markSeen(deviceKV, markKey, lastTs) }}>{inner}</Link>
        : <div className={cls}>{inner}</div>}
    </li>
  )
}

export function UnreadView() {
  const list = useBots()
  const [, tick] = useState(0)
  const [only, setOnly] = useState(() => readUnreadOnly(deviceKV))
  const [limit, setLimit] = useState(GLANCE_PAGE)
  useEffect(() => onSeen(() => tick(n => n + 1)), [])
  const bots = list.data?.bots ?? []
  const clones = useAllClones().data?.instances ?? []
  const seen = list.data ? withClones(seedSeen(deviceKV, bots), clones) : {}
  const cloneBy = new Map(clones.map(c => [cloneKey(c.agent, c.id), c]))
  const by = { ...unreadByBot(bots, seen), ...unreadByClone(clones, seen) }
  const now = Date.now()
  // Read: every agent with a message this week or anything unread. The key names what is read: these agents, as of their newest message.
  // A running clone's thread is listed under its mark's name (agent/clone id), beside the agents.
  const tails = [...bots, ...clones.map(c => ({ bot: cloneKey(c.agent, c.id), lastChat: c.lastChat }))]
  const who = [...new Set([...botsWithRecent(tails, now), ...botsWithUnread(by)])].sort()
  const key = who.map(w => `${w}@${tails.find(b => b.bot === w)?.lastChat?.ts}`).join(',')
  const lines = useSharedPoll(`unread:${key}`, async () => {
    const got = await Promise.all(who.map(async w => {
      const c = cloneBy.get(w)
      const msgs = (await api.chatThread(c ? c.agent : w, c ? c.id : THREAD, { limit: GLANCE_READ })).messages
      return [w, c ? msgs.filter(m => m.direction !== 'out' || !(m.system || isCloneDiagnostic(m.text))) : msgs] as const
    }))
    return Object.fromEntries(got) as Record<string, ChatLine[]>
  }, 30_000)

  if (!list.data) return <Loading />
  const count = totalUnread(by)
  const all = recentRows(lines.data ?? {}, seen, { unreadOnly: only, since: now - RECENT_DAYS * 86_400_000 })
  const rows = all.slice(0, limit)
  // The heading counts the unread messages listed (the menu's count is replies per agent, which can include one the mark already covers).
  const shown = lines.data ? all.filter(r => r.unread).length : count
  const byName = new Map(bots.map(b => [b.bot, b]))
  const toggle = (on: boolean) => { setOnly(on); setLimit(GLANCE_PAGE); writeUnreadOnly(deviceKV, on) }
  return (
    <div className="mx-auto w-full max-w-[640px]" data-testid="unread">
      <div className="ph mb-2 flex items-center gap-2">
        <h1 className="flex-1">Unread{shown > 0 && <span className="unread ml-2 align-middle" data-testid="unread-count">{shown}</span>}</h1>
        {count > 0 && (
          <Button variant="outline" size="sm" className="max-desk:h-11" onClick={() => { markAllRead(deviceKV, bots, clones); readReport().read(allReadMarks(bots, clones)) }} data-testid="unread-mark-all">
            <CheckCheckIcon aria-hidden /> Mark all read
          </Button>
        )}
      </div>
      <label className="mb-2 flex min-h-9 items-center gap-2 text-base text-dim">
        <Switch checked={only} onCheckedChange={toggle} aria-label="Unread only" data-testid="unread-only" />
        Unread only
      </label>
      {!lines.data && who.length > 0 ? <Loading />
        : rows.length === 0
          ? <div className="empty" data-testid="unread-empty">{only ? 'All caught up' : 'Nothing recent'}</div>
          : (
            <>
              <ul className="botlist m-0 list-none p-0" aria-label="Recent messages">
                {rows.map(r => { const c = cloneBy.get(r.bot); const b = byName.get(c ? c.agent : r.bot); return b ? <Row key={`${r.bot}/${r.id}`} b={b} r={r} now={now} {...(c ? { clone: c } : {})} /> : null })}
              </ul>
              {all.length > limit && (
                <Button variant="outline" size="sm" className="mx-auto mt-3 flex max-desk:h-11" onClick={() => setLimit(n => n + GLANCE_PAGE)} data-testid="unread-more">Show more</Button>
              )}
            </>
          )}
    </div>
  )
}
