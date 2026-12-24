// The Steward of a trusted worker, talked to from the primary (docs/STEWARD.md#from-your-primary): a normal chat over the
// worker's own connection. What this computer kept of it shows at once, also while the worker is offline; then "offline"
// stands where the send box was. What the connection does not carry is not drawn: files, reactions, Edit and Delete, the
// board, the call and the agent's menu are that computer's.

import { api, type BotBrief } from '../api.ts'
import { MEMBER_CAPS } from '../chat-caps.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { useChatThread } from '../useChatThread.ts'
import { useJumpTo } from '../useJumpTo.ts'
import type { ChatLine } from '../api.ts'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BotPageTitle } from './BotPageTitle.tsx'
import { RemoteNote } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread, type ChatThreadProps } from './ChatThread.tsx'
import { usePoll } from '../hooks.ts'
import { StewardTerminal } from './StewardTerminal.tsx'
import { usePageView, ViewSwitch } from './ViewSwitch.tsx'
import type { PageView } from '../page-view.ts'

export const NO_FILES = "Files can't be sent to another computer's Steward yet."
export type StewardEntry = Pick<BotBrief, 'bot' | 'running' | 'remote' | 'workerSteward'> & Partial<Pick<BotBrief, 'picture' | 'emoji' | 'permissionsWaiting'>>

export function WorkerStewardChat({ entry, embed = false }: { entry: StewardEntry; embed?: boolean }) {
  // Turned off there, or too old: nothing is kept and nothing can be read, so nothing is asked for.
  const readable = entry.workerSteward === 'ready' || entry.workerSteward === 'offline'
  // The same switch an agent's page has, where this device may use the terminal at all.
  const asks = readable && !embed
  const access = usePoll(() => asks ? api.termAccess() : Promise.resolve(null), asks ? 30_000 : 0)
  const [view, onView] = usePageView()
  const terminal = asks && access.data?.allowed === true ? { view, onView } : undefined
  const t = useChatThread(readable ? entry.bot : null, THREAD, true, { viewing: terminal?.view !== 'terminal' })
  const { goTo, focus } = useJumpTo(t.loadUntil)
  return (
    <WorkerStewardScreen entry={entry} embed={embed} terminal={terminal} lines={t.lines} chat={{
      live: entry.workerSteward === 'offline' ? undefined : t.live, onJumpTo: goTo, focus, onSent: t.refresh,
      history: { more: t.more, loading: t.loadingEarlier, failed: t.earlierFailed, load: t.loadEarlier, seenAt: t.seenAt },
    }} />
  )
}

/** The page, from what is known: drawn the same on the server (tests) as in the browser. */
export function WorkerStewardScreen({ entry, lines, embed = false, chat = {}, terminal }: {
  entry: StewardEntry; lines: ChatLine[]; embed?: boolean; chat?: Partial<ChatThreadProps>
  /** The Chat / Terminal switch (absent: chat only). */
  terminal?: { view: PageView; onView: (v: PageView) => void }
}) {
  const host = entry.remote?.host ?? ''
  const label = useBotLabel(entry.bot)
  const s = entry.workerSteward
  const asking = entry.permissionsWaiting ?? 0
  const inTerminal = terminal?.view === 'terminal'
  return (
    <>
      {!embed && <BotPageTitle bot={entry.bot} name={entry.remote?.bot ?? entry.bot} host={host} picture={entry.picture} emoji={entry.emoji} status={s === 'ready' ? 'online' : 'off'} reach={false} />}
      {s === 'update' ? <RemoteNote testid="steward-update">Update {host} to talk to its Steward. <Link to="/machines" className="linkish">Computers</Link></RemoteNote>
        : s === 'off' ? <RemoteNote testid="steward-off">Talking to this Steward from here is turned off on {host}. It is turned on there: Agent settings, Steward.</RemoteNote>
        : (
          // As an agent's page: the chat (a half-written message, its place) stays as it was behind the terminal.
          <div className={embed ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col gap-1.5'}>
            {terminal && <ViewSwitch name="agent" view={terminal.view} onView={terminal.onView} />}
            {inTerminal && <StewardTerminal worker={host} offline={s === 'offline'} />}
            <div className={inTerminal ? 'hidden' : embed ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
              <ChatThread
                {...chat}
                bot={entry.bot} thread={THREAD} lines={lines}
                composer readOnly={s === 'offline'} noFiles={NO_FILES} ownEdits={false}
                replies links
                caps={MEMBER_CAPS} fixedStatus={{ up: s === 'ready' }}
                youLabel="you" botLabel={label}
                emptyText={s === 'offline' ? 'Nothing here yet.' : entry.running ? `Nothing here yet. Say hello to ${host}'s Steward.` : `Nothing here yet. Your first message starts ${host}'s Steward.`}
                composerNote={asking ? <RemoteNote testid="steward-asking">It is asking to use a tool. Allow or Deny is given on {host}.</RemoteNote> : undefined}
              />
            </div>
          </div>
        )}
      {s === 'offline' && !inTerminal && <p className="m-0 flex min-h-11 items-center justify-center rounded-md border border-border px-3 text-sm text-muted-foreground" role="status" data-testid="steward-offline">{host} is offline. You can write to it when it is back.</p>}
    </>
  )
}
