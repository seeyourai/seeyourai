// The wordmark: the eye-in-rounded-square motif (the only mark that already existed) and the name, as a
// link to Home. Text, not an asset: there is no real logo file. In the phone's header and at the top of
// the bot list.

import { Link } from './bot-parts.tsx'

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link className={`wordmark${className ? ` ${className}` : ''}`} to="/" aria-label="See Your AI, Home">
      <span className="mark">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      </span>
      <span className="name">See Your AI</span>
      <span className="sub">your agents</span>
    </Link>
  )
}
