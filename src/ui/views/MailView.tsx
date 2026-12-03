// Mail: the UI of the operator's own mail identity, claude_dispatch. The picker is the LIVE
// roster plus any peer with mail history. It sends through /api/mailgraph/send.
//
// A sent message is "delivered" in the bot's inbox and "seen" once the bot moved it, never
// "read".

import { useEffect, useMemo, useRef, useState } from 'react'
import { api, clock, type InboxThread, type InboxMessageView } from '../api.ts'
import { qualify } from '../bot-identity.ts'
import { usePoll, usePathname, navigate, usePersistentSet } from '../hooks.ts'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'
import { MailComposer } from '../components/MailComposer.tsx'
import { LinkedText } from '../components/LinkedText.tsx'

// Honest wording for a message's state, from the operator's seat.
function stateLabel(m: InboxMessageView): { text: string; tone: string } {
  if (m.dir === 'out') {
    return m.state === 'processed'
      ? { text: 'seen', tone: 'var(--ok)' }
      : { text: 'delivered', tone: 'var(--text-faint)' }
  }
  return m.state === 'processed'
    ? { text: 'read', tone: 'var(--text-faint)' }
    : { text: 'new', tone: 'var(--accent)' }
}

// A star that pins/unpins a bot without triggering the row's select.
function PinStar({ pinned, onToggle }: { pinned: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="pinstar"
      aria-label={pinned ? 'Unpin bot' : 'Pin bot'}
      aria-pressed={pinned}
      title={pinned ? 'Unpin' : 'Pin for quick access'}
      onClick={e => { e.stopPropagation(); onToggle() }}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill={pinned ? 'var(--accent)' : 'none'} stroke={pinned ? 'var(--accent)' : 'currentColor'} strokeWidth="2" strokeLinejoin="round">
        <path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 18.6 5.9 21.3l1.2-6.6L2.3 9.5l6.6-.9z"/>
      </svg>
    </button>
  )
}

function PeerList({ peers, active, onPick, isPinned, onPin }: {
  peers: { bot: string; host: string | null; running: boolean; unread: number; last: string | null }[]
  active: string | null
  onPick: (bot: string) => void
  isPinned: (bot: string) => boolean
  onPin: (bot: string) => void
}) {
  return (
    <div className="card split-list">
      <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 8 }}>Bots</div>
      {peers.length === 0 && <Empty>No bots yet.</Empty>}
      {peers.map(p => (
        <div
          key={p.bot}
          className="frow"
          style={{
            justifyContent: 'space-between',
            background: active === p.bot ? 'var(--raised)' : undefined,
            borderLeft: active === p.bot ? '2px solid var(--accent)' : '2px solid transparent',
          }}
          onClick={() => onPick(p.bot)}
          title={p.running ? 'running' : 'not running'}
        >
          <span className="row" style={{ gap: 8, minWidth: 0 }}>
            <span className={`dot ${p.running ? 'ok' : 'off'}`} />
            {/* Two-line in the narrow list so the bot name never gets truncated
                away by the @host — name on top, host beneath, both full. */}
            <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.bot}</span>
              {p.host && <span className="botname-host" style={{ fontSize: 11 }}>@{p.host}</span>}
            </span>
          </span>
          <span className="row" style={{ gap: 6, flex: 'none' }}>
            {p.unread > 0 && (
              <span className="tag" style={{ color: '#fff', background: 'linear-gradient(90deg,var(--accent-from),var(--accent-to))', borderColor: 'transparent' }}>
                {p.unread}
              </span>
            )}
            <PinStar pinned={isPinned(p.bot)} onToggle={() => onPin(p.bot)} />
          </span>
        </div>
      ))}
    </div>
  )
}

// The one-tap quick-switch row of pinned bots ("quick links to bots").
function PinnedRow({ pins, unreadOf, hostOf, active, onPick }: {
  pins: string[]
  unreadOf: (bot: string) => number
  hostOf: (bot: string) => string | null
  active: string | null
  onPick: (bot: string) => void
}) {
  if (pins.length === 0) return null
  return (
    <div className="chips" style={{ marginBottom: 12 }}>
      <span className="tiny faint" style={{ alignSelf: 'center', marginRight: 2 }}>★</span>
      {pins.map(bot => {
        const u = unreadOf(bot)
        return (
          <span key={bot} className={`chip ${active === bot ? 'on' : ''}`} onClick={() => onPick(bot)}>
            <BotName bot={bot} host={hostOf(bot)} dot />
            {u > 0 && <span className="tag" style={{ color: '#fff', background: 'linear-gradient(90deg,var(--accent-from),var(--accent-to))', borderColor: 'transparent', marginLeft: 4 }}>{u}</span>}
          </span>
        )
      })}
    </div>
  )
}

function Conversation({ bot, host, onRead }: { bot: string; host: string | null; onRead: () => void }) {
  const conv = usePoll(() => api.inboxConversation(bot), 6000, [bot])
  const { selfHost } = useHostMap()
  const [sendErr, setSendErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const endRef = useRef<HTMLDivElement | null>(null)

  const messages = useMemo(() => conv.data?.messages ?? [], [conv.data])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [messages.length])

  // Having the conversation ON SCREEN is what "read" means from a human's seat,
  // so inbound mail still pending is marked read once it renders — that moves it
  // inbox → seen server-side, which is what clears the peer's unread badge.
  // Self-limiting: after the reload the messages are `processed`, so this stops.
  useEffect(() => {
    if (!messages.some(m => m.dir === 'in' && m.state === 'pending')) return
    void api.inboxMarkRead(bot)
      .then(() => { conv.reload(); onRead() })
      .catch(() => { /* transient; the 6s poll retries */ })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, bot])

  // Continue the existing thread when there is one; a first message to a fresh
  // bot starts a new conversation (no id).
  const latestConversationId = messages.length ? messages[messages.length - 1]!.conversation_id : undefined

  // Address a bot on ANOTHER host by its qualified bot@host so mail
  // routes cross-host; a bot on this host is reached by bare name (sending
  // to bot@selfhost would try to route to ourselves remotely). Both go
  // through the same server send path (routeMessage / parseBotAddress).
  // The composer's mic passes the same name; it is transcribed on this host either way.
  const isRemote = !!host && !!selfHost && host !== selfHost
  const to = isRemote ? qualify(bot, host!) : bot

  const send = async (text: string) => {
    setSending(true); setSendErr(null)
    try {
      await api.mailSend(to, text, { conversationId: latestConversationId })
      conv.reload()
    } catch (e) {
      setSendErr(e instanceof Error ? e.message : String(e))
      throw e // let the composer keep the draft on failure
    } finally {
      setSending(false)
    }
  }

  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <BotName bot={bot} host={host} dot />
      </div>
      {conv.error && !conv.data && <ErrorBox error={conv.error} />}
      {!conv.data && conv.loading && <Loading what={`Loading conversation with ${bot}`} />}
      {conv.data && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', maxHeight: '56vh', overflow: 'auto' }}>
          {messages.length === 0 && <Empty>No messages with {qualify(bot, host)} yet — say hello.</Empty>}
          {messages.map(m => {
            const st = stateLabel(m)
            return (
              <div key={m.id} className={`bubble-row ${m.dir}`}>
                <div className={`bubble ${m.dir}`}>
                  {m.subject && <div className="tiny" style={{ opacity: .8, marginBottom: 3 }}>{m.subject}</div>}
                  <LinkedText text={m.text} links />
                </div>
                <span className="bubble-ts">
                  {m.dir === 'out' ? 'you' : qualify(bot, host)} · {clock(m.ts)} · <span style={{ color: st.tone }}>{st.text}</span>
                </span>
              </div>
            )
          })}
          <div ref={endRef} />
        </div>
      )}

      {sendErr && <div style={{ marginTop: 8 }}><ErrorBox error={sendErr} /></div>}
      <MailComposer onSend={send} sending={sending} placeholder={`message ${qualify(bot, host)}…`} voiceBot={to} />
    </div>
  )
}

export function MailView() {
  const pathname = usePathname()
  const bot = new URLSearchParams(pathname.split('?')[1] ?? '').get('bot')

  const peersState = usePoll(() => api.peers(), 20_000)
  const inbox = usePoll(() => api.inboxThreads(), 8000)

  // Every bot across every host (so any bot on the network is messageable),
  // unioned with every peer the operator has mail history with. Each carries its
  // host, so the picker shows — and sends to — the canonical bot@host identity.
  const peers = useMemo(() => {
    const threadBy = new Map<string, InboxThread>((inbox.data?.threads ?? []).map(t => [t.bot, t]))
    const running = new Map<string, boolean>()
    const hostOf = new Map<string, string | null>()
    for (const host of peersState.data?.peers ?? []) {
      for (const b of host.bots) {
        running.set(b.name, b.status === 'RUNNING')
        if (!hostOf.has(b.name)) hostOf.set(b.name, host.name)
      }
    }
    const names = new Set<string>([...running.keys(), ...threadBy.keys()])
    return [...names]
      .map(bot => ({
        bot,
        host: hostOf.get(bot) ?? null,
        running: running.get(bot) ?? false,
        unread: threadBy.get(bot)?.unread ?? 0,
        last: threadBy.get(bot)?.last ?? null,
      }))
      // running bots first, then by most-recent activity, then name
      .sort((a, b) =>
        Number(b.running) - Number(a.running) ||
        (b.last ?? '').localeCompare(a.last ?? '') ||
        a.bot.localeCompare(b.bot))
  }, [peersState.data, inbox.data])

  const hostOf = (b: string): string | null => peers.find(p => p.bot === b)?.host ?? null

  const setBot = (b: string) => navigate(`/messages?bot=${encodeURIComponent(b)}`)
  const pinned = usePersistentSet('sya:pinned-bots')
  const unreadOf = (b: string) => peers.find(p => p.bot === b)?.unread ?? 0
  // Pinned order follows the pin list; keep only pins that still resolve to a
  // known peer so a retired bot's pin quietly drops off.
  const pinList = pinned.values.filter(b => peers.some(p => p.bot === b))

  const totalUnread = peers.reduce((a, p) => a + p.unread, 0)

  if (!peersState.data && !inbox.data) {
    return peersState.error ? <ErrorBox error={peersState.error} /> : <Loading what="Opening your inbox" />
  }

  return (
    <>
      <div className="row between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <span className="small muted">
          Your inbox as <span className="mono-sm">claude_dispatch</span> — message any bot, no account needed.
        </span>
        <span className="row" style={{ gap: 8 }}>
          {totalUnread > 0 && <span className="pill"><b>{totalUnread}</b> unread</span>}
        </span>
      </div>

      <PinnedRow pins={pinList} unreadOf={unreadOf} hostOf={hostOf} active={bot} onPick={setBot} />

      <div className="split">
        <PeerList peers={peers} active={bot} onPick={setBot} isPinned={pinned.has} onPin={pinned.toggle} />
        <div className="split-main">
          {/* Keyed: switching bots drops the old draft and any clip still being transcribed for it. */}
          {bot ? <Conversation key={bot} bot={bot} host={hostOf(bot)} onRead={inbox.reload} /> : <div className="empty">Pick a bot to open the conversation.</div>}
        </div>
      </div>
    </>
  )
}
