// The two quiet signs of a web chat that say whether the bot has you.
//
// Ticks, in the meta line of your own message (words and state machine: lib/channels/chat-receipts.ts):
//   a clock          saved, and not in the bot's session yet ("waiting for <bot>")
//   one tick         the web channel put it into the bot's session
//   two ticks        the bot picked it up (its transcript shows it, or it answered)
// Tapping the ticks (or a long press, or hovering on a computer) says it in plain words with the time.
//
// The row at the bottom of the thread (chat-ticks.ts workRow): the bot's picture and three quiet dots
// with "<bot> is working…" while it is on a turn, "waiting for permission" while a prompt waits for
// you, "offline" when it is not running. Nothing when it is idle.

import { useState } from 'react'
import { ClockIcon } from 'lucide-react'
import { api, type BotPermissions } from '../api.ts'
import { tickWords, type ChatReceipt } from '../../lib/channels/chat-receipts.ts'
import { workRow, type WorkRow as WorkRowWords } from '../chat-ticks.ts'
import { useBotWorking } from '../useBotWorking.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useChatCaps } from '../chat-caps.ts'
import { BotPicture } from './BotPicture.tsx'

const clock = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** One check mark; two of them overlap for "picked up". */
function Check({ x = 0 }: { x?: number }) {
  return <path d={`M${1.5 + x} 6.5 L${4.5 + x} 9.5 L${10 + x} 3`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
}

/** The ticks on one of your messages. `name` is the bot as the chat names it. */
export function Ticks({ bot, name, receipt }: { bot: string; name: string; receipt: ChatReceipt }) {
  const { up } = useBotWorking(bot)
  const [open, setOpen] = useState(false)
  const w = tickWords(receipt, { bot: name, clock, up })
  return (
    <>
      {' '}
      <button type="button" className={`chat-ticks ${w.kind}`} data-testid="chat-ticks" data-kind={w.kind} aria-label={w.title} aria-expanded={open} title={w.title}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}>
        {w.kind === 'queued'
          ? <><ClockIcon aria-hidden="true" className="chat-clock" /><span>{w.label}</span></>
          : <svg aria-hidden="true" viewBox="0 0 16 12" width="16" height="12"><Check />{w.kind === 'started' && <Check x={4} />}</svg>}
      </button>
      {open && <span className="chat-tick-note" role="status" data-testid="chat-tick-note">{w.title}</span>}
    </>
  )
}

/** The bot's picture and three quiet dots, with what it is doing. */
export function WorkingRow({ bot, label, text, kind = 'working' }: { bot: string; label: string; text?: string; kind?: 'working' | 'permission' | 'offline' }) {
  const words = text ?? `${label} is working…`
  return (
    <div className={`chat-row out chat-working ${kind}`} role="status" aria-label={words.replace('…', '')} data-testid="chat-working" data-kind={kind}>
      <BotPicture bot={bot} size="sm" className="mr-2 mt-0.5" />
      <div className="chat-bubble chat-dots">
        {kind === 'working' && <span className="chat-dots-i" aria-hidden="true"><i /><i /><i /></span>}
        <span className="chat-working-text tiny faint">{words}</span>
      </div>
    </div>
  )
}

/**
 * What ends the thread. `grace`: your message was just sent (chat-status.ts showsWorking), so the bot is
 * about to start.
 */
export function BotStatusRow({ bot, label, grace }: { bot: string; label: string; grace: boolean }) {
  const row = useWorkRow(bot, label, grace)
  return row ? <WorkingRow bot={bot} label={label} text={row.text} kind={row.kind} /> : null
}

/**
 * What the row at the end of the thread says (chat-ticks.ts workRow), or null. The turn block reads
 * it too, as the latest action under "Working for …". `working` overrides the bot list's word (a
 * clone's own liveness); undefined = the list's. `on` false (a read-only thread): nothing is asked.
 */
export function useWorkRow(bot: string, label: string, grace: boolean, working?: boolean, on = true): WorkRowWords | null {
  const live = useBotWorking(bot)
  const busy = working ?? live.working
  const up = live.up
  const caps = useChatCaps()
  // Only a bot that is running can be waiting on a prompt, and only a bot at work asks for one: read every 5 s then, every 20 s
  // when it is idle (a phone left on the chat woke every 5 s for nothing). A shared poll, a stat on the daemon.
  const ask = on && caps.botStatus
  const perm = useSharedPoll<BotPermissions | null>(`chat-permissions:${ask ? '' : 'off:'}${bot}`, () => (up === false || !ask ? Promise.resolve(null) : api.permissions(bot).catch(() => null)), busy || grace ? 5000 : 20_000)
  if (!on) return null
  return workRow({ name: label, up, working: busy, grace, permission: (perm.data?.pending.length ?? 0) > 0 })
}
