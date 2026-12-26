// The member's messenger (docs/WHO-CAN-TALK.md#people): what a device approved for a person shows,
// in place of the whole dashboard. One agent: its chat, full height. Several: a list, then a chat with a back arrow.
// A small menu: Notifications and Sign out. No sidebar, no pages, no settings, no boards, no computers, no Terminal,
// no "unlock". Every read comes from the routes a member may call (src/access/member-policy.ts), which the network
// audit in tests/messenger.test.tsx pins.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftIcon, EllipsisVerticalIcon, MicIcon, SquareIcon } from 'lucide-react'
import { api, type MeInfo } from '../api.ts'
import { MEMBER_CAPS } from '../chat-caps.ts'
import { navigate, useDismiss, usePathname, usePoll } from '../hooks.ts'
import { useChatThread } from '../useChatThread.ts'
import { useJumpTo } from '../useJumpTo.ts'
import { registerNames } from '../bot-names.ts'
import { deviceKV } from '../chat-seen.ts'
import { hasList, markSeenAt, MESSENGER_WORDS, messengerRoute, readSeenAt, seenAnywhere, type MemberAgent, type MessengerRoute } from '../messenger.ts'
import { usePushSwitch } from '../usePush.ts'
import { ChatThread, CHAT_BUTTON_SIZE } from '../components/ChatThread.tsx'
import { ReachGate } from '../components/Unreachable.tsx'
import { MemberPicture, MessengerList, type Tail } from '../components/MessengerList.tsx'
import { Button } from '../components/ui/button.tsx'
import { Switch } from '../components/ui/switch.tsx'

const LIST_MS = 15_000

/** Sign out of this device; the sign-in page is where it lands. */
export async function memberSignOut(): Promise<void> {
  try { await api.logout() } catch { /* the page goes to sign-in either way */ }
  try { window.location.href = '/login' } catch { /* */ }
}

/** The menu: Notifications on/off and Sign out. Nothing else. */
function MessengerMenu() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)
  useDismiss(open, box, () => setOpen(false))
  return (
    <div ref={box} className="relative flex-none">
      <Button type="button" variant="ghost" size="icon-lg" className="rounded-full" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="messenger-menu-button">
        <EllipsisVerticalIcon aria-hidden />
      </Button>
      {open && <MessengerMenuPanel />}
    </div>
  )
}

function MessengerMenuPanel() {
  const { support, on, busy, error, set, inApp } = usePushSwitch()
  const blocked = !support.ok && support.why !== 'blocked'
  return (
    <div className="absolute top-full right-0 z-20 mt-1 flex w-64 flex-col gap-1 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md" role="menu" data-testid="messenger-menu">
      {!inApp && (
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-2 text-sm" htmlFor="messenger-push">
          <span>{MESSENGER_WORDS.notifications}</span>
          <Switch id="messenger-push" checked={on} disabled={blocked || busy} onCheckedChange={set} aria-label={MESSENGER_WORDS.notifications} />
        </label>
      )}
      {!inApp && !support.ok && <p className="m-0 px-2 text-xs text-muted-foreground" data-testid="messenger-push-hint">{support.hint}</p>}
      {error && <p className="m-0 px-2 text-xs text-err" role="alert">{error}</p>}
      <Button type="button" variant="ghost" className="min-h-11 justify-start" role="menuitem" onClick={() => void memberSignOut()} data-testid="messenger-signout">{MESSENGER_WORDS.signOut}</Button>
    </div>
  )
}

/** A voice note: tap to record, tap to stop. It is turned into words by the host (POST /api/voice/transcribe?bot=<agent>) and sent as a message. */
export function MessengerMic({ bot, thread, onSent }: { bot: string; thread: string; onSent: () => void }) {
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle')
  const [note, setNote] = useState<string | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  useEffect(() => () => { try { if (rec.current?.state === 'recording') rec.current.stop() } catch { /* */ } }, [])
  const start = async () => {
    setNote(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const r = new MediaRecorder(stream)
      const chunks: Blob[] = []
      r.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      r.onstop = () => {
        for (const t of stream.getTracks()) t.stop()
        const blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' })
        setState('sending')
        api.transcribe(blob, bot)
          .then(async t => {
            if (t.empty || !t.text.trim()) { setNote('Nothing was heard. Try again.'); return }
            await api.chatSend(bot, thread, t.text.trim())
            onSent()
          })
          .catch(() => setNote('The voice message did not go. Try again.'))
          .finally(() => setState('idle'))
      }
      rec.current = r
      r.start()
      setState('recording')
    } catch {
      setNote('The microphone is not available.')
    }
  }
  const stop = () => { try { rec.current?.stop() } catch { setState('idle') } }
  return (
    <>
      <Button type="button" size="icon-lg" className={`chat-mic ${CHAT_BUTTON_SIZE}`} aria-label={state === 'recording' ? 'Stop and send the voice message' : 'Record a voice message'} aria-pressed={state === 'recording'}
        disabled={state === 'sending'} onClick={() => (state === 'recording' ? stop() : void start())} data-testid="messenger-mic">
        {state === 'recording' ? <SquareIcon aria-hidden /> : <MicIcon aria-hidden />}
      </Button>
      {note && <span className="sr-only" role="status">{note}</span>}
    </>
  )
}

/** One agent's chat on the person's own thread. */
function MessengerChat({ agent, voice }: { agent: MemberAgent; voice: boolean }) {
  const t = useChatThread(agent.name, agent.thread, true, { viewing: true })
  const { goTo, focus } = useJumpTo(t.loadUntil)
  const newest = t.lines[t.lines.length - 1]?.ts
  useEffect(() => { if (newest && !document.hidden) markSeenAt(deviceKV, agent.name, newest) }, [agent.name, newest])
  return (
    <ChatThread
      bot={agent.name}
      thread={agent.thread}
      lines={t.lines}
      live={t.live}
      composer
      attach
      reactions
      // Reply (a quote) in a message's menu, as on the Chat tab; the default send (chatSend / chatAttach) carries replyTo.
      replies
      onJumpTo={goTo}
      focus={focus}
      links
      fit
      caps={MEMBER_CAPS}
      fixedStatus={{ up: agent.running }}
      history={{ more: t.more, loading: t.loadingEarlier, failed: t.earlierFailed, load: t.loadEarlier, seenAt: t.seenAt }}
      onSent={t.refresh}
      composerMic={voice ? <MessengerMic bot={agent.name} thread={agent.thread} onSent={t.refresh} /> : undefined}
      youLabel="you"
      botLabel={agent.displayName}
      emptyText={`Nothing here yet. Say hello to ${agent.displayName}.`}
      className="min-h-0 flex-1"
    />
  )
}

/** The newest line of the person's thread with each agent, for the list. Each is a read of the person's own thread. */
function useTails(agents: readonly MemberAgent[], enabled: boolean): Record<string, Tail | undefined> {
  const key = agents.map(a => `${a.name}/${a.thread}`).join(',')
  const q = usePoll(async () => {
    const out: Record<string, Tail | undefined> = {}
    await Promise.all(agents.map(async a => {
      try {
        const d = await api.chatThread(a.name, a.thread, { limit: 1 })
        const m = d.messages?.[d.messages.length - 1]
        if (m && typeof m.text === 'string') out[a.name] = { text: m.text, direction: m.direction === 'in' ? 'in' : 'out', ts: m.ts }
      } catch { /* no thread yet: no last line */ }
    }))
    return out
  }, LIST_MS, [key], enabled)
  return q.data ?? {}
}

export function MessengerView() {
  const pathname = usePathname()
  const me = usePoll<MeInfo>(() => api.me(), 30_000)
  const agents = useMemo(() => me.data?.agents ?? [], [me.data])
  // Names are read from the page's registry; the messenger's only source for them is /api/me.
  useLayoutEffect(() => { registerNames(agents.map(a => ({ bot: a.name, displayName: a.displayName })), { partial: true }) }, [agents])
  const route = useMemo(() => (me.data ? messengerRoute(pathname, agents) : null), [pathname, agents, me.data])
  useEffect(() => { if (route?.kind === 'redirect') navigate(route.to, { replace: true }) }, [route])
  const tails = useTails(agents, route?.kind === 'list')
  return <MessengerScreen me={me.data} failed={!!me.error && !me.data} route={route} tails={tails} seen={seenAnywhere(readSeenAt(deviceKV), agents)} />
}

/** The messenger as drawn from what is known: no reads of its own here, so a test can draw it. */
export function MessengerScreen({ me, failed = false, route, tails, seen }: {
  me: MeInfo | null
  failed?: boolean
  route: MessengerRoute | null
  tails: Readonly<Record<string, Tail | undefined>>
  seen: Readonly<Record<string, string>>
}) {
  const agents = me?.agents ?? []
  const title = route?.kind === 'chat' ? route.agent.displayName : me?.person?.name ?? ''
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground" data-testid="messenger" data-shell="messenger">
      <header className="flex min-h-14 flex-none items-center gap-2 border-b border-border px-2" data-testid="messenger-header">
        {route?.kind === 'chat' && hasList(agents)
          ? <Button asChild variant="ghost" size="icon-lg" className="rounded-full"><a href="/" aria-label="Back to your chats" onClick={e => { e.preventDefault(); navigate('/') }}><ArrowLeftIcon aria-hidden /></a></Button>
          : <span className="w-2 flex-none" aria-hidden />}
        {route?.kind === 'chat' && <MemberPicture agent={route.agent} size="sm" />}
        <h1 className="m-0 min-w-0 flex-1 truncate text-base font-semibold" data-testid="messenger-title">{title}</h1>
        <MessengerMenu />
      </header>
      <ReachGate>
        {route?.kind === 'chat' ? <MessengerChat key={route.agent.name} agent={route.agent} voice={me?.voice.transcribe === true} />
          : route?.kind === 'list' ? <div className="min-h-0 flex-1 overflow-y-auto"><MessengerList agents={agents} tails={tails} seen={seen} /></div>
          : route?.kind === 'none' ? <p className="m-0 p-4 text-sm text-muted-foreground" data-testid="messenger-empty">{MESSENGER_WORDS.noAgents}</p>
          : failed ? <p className="m-0 p-4 text-sm text-muted-foreground" role="alert" data-testid="messenger-error">{MESSENGER_WORDS.loadFailed}</p>
          : <p className="m-0 p-4 text-sm text-muted-foreground" role="status">{MESSENGER_WORDS.loading}</p>}
      </ReachGate>
    </div>
  )
}
