// Two small buttons beside a bot's name: Call (Talk with it, and the call starts as Talk opens) and Text (its chat). Icon and an accessible name, 44px to touch.
// Where they lead is work-links.ts reachOf. While a call is live there is no Call: the call float
// (CallFloat.tsx) is the way back to it, and a second Call beside it would read as a second call.

import { reachOf, type PeerAddr } from '../work-links.ts'
import { Link } from './bot-parts.tsx'
import { useLiveCallBot } from '../CallSession.tsx'

const Phone = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />
  </svg>
)
const Bubble = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 12a8 8 0 0 1-11.7 7L4 20l1.1-4.6A8 8 0 1 1 21 12Z" />
  </svg>
)

export function ReachButtons({ bot, host, peers, showText = true }: { bot: string; host?: string; peers?: readonly PeerAddr[]; showText?: boolean }) {
  const go = reachOf({ bot, host }, peers)
  const inCall = useLiveCallBot() !== null
  if (!go || (inCall && !showText)) return null
  const who = host ? `${bot} on ${host}` : bot
  return (
    <span className="reach" data-testid="reach">
      {!inCall && <Link className="reach-btn" to={go.call}><Phone /><span className="sr-only">Call {who}</span></Link>}
      {showText && <Link className="reach-btn" to={go.text}><Bubble /><span className="sr-only">Text {who}</span></Link>}
    </span>
  )
}
