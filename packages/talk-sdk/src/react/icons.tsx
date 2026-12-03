// The few pictures the pieces use, drawn: no font decides what they look like.

import type { ReactNode } from 'react'

const svg = (children: ReactNode) => (
  <svg className="psdk-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {children}
  </svg>
)
export const MicIcon = () => svg(<><rect x="9" y="3" width="6" height="11.5" rx="3" fill="currentColor" stroke="none" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>)
/** Sound: a voice, hands-free. */
export const WavesIcon = () => svg(<path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 7.5v9M20 10.5v3" />)
export const SpeakerIcon = () => svg(<><path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z" fill="currentColor" /><path d="M16 9a4.2 4.2 0 0 1 0 6M18.8 6.2a8.2 8.2 0 0 1 0 11.6" /></>)
export const StopIcon = () => svg(<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none" />)
/** Busy: turns around its exact centre. */
export const Ring = ({ className = '' }: { className?: string }) => <span className={`psdk-ring ${className}`} aria-hidden="true" />
