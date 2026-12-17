// The wordmark: the eye-in-rounded-square motif (the only mark that already existed) and the name, as a
// link to Home. Text, not an asset: there is no real logo file. In the phone's header and at the top of
// the bot list.

import { Link } from './bot-parts.tsx'
import { brand, DEFAULT_UI_BRAND, isShortBrandName } from '../brand.ts'

export function Wordmark({ className }: { className?: string }) {
  const b = brand()
  return (
    <Link className={`wordmark${isShortBrandName(b.name) ? ' wordmark-short' : ''}${className ? ` ${className}` : ''}`} to="/" aria-label={`${b.name}, Home`}>
      {b.id !== DEFAULT_UI_BRAND.id ? (
        // Another pack: its own mark is the whole tile (/icon-small.svg: the pack's small icon, or its full icon).
        <span className="mark" style={{ background: 'none' }}><img src="/icon-small.svg" alt="" width={22} height={22} style={{ borderRadius: 7 }} /></span>
      ) : (
      <span className="mark">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      </span>
      )}
      <span className="name">{b.name}</span>
      {b.tagline && <span className="sub">{b.tagline}</span>}
    </Link>
  )
}
