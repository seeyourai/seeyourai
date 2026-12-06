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
/** A microphone struck through: the mic is muted. */
export const MicOffIcon = () => svg(<><path d="M9 9.5V6a3 3 0 0 1 5.6-1.5M15 9.5v2a3 3 0 0 1-4.6 2.5" /><path d="M5.5 11.5a6.5 6.5 0 0 0 10.2 5.3M18.5 11.5a6.4 6.4 0 0 1-.4 2.2M12 18v3" /><path d="M4 4l16 16" /></>)
/** A padlock: the recording is locked on. */
export const LockIcon = () => svg(<><rect x="5.5" y="10.5" width="13" height="9.5" rx="2.5" fill="currentColor" stroke="none" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>)
export const StopIcon = () => svg(<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none" />)
/** Busy: turns around its exact centre. */
export const Ring = ({ className = '' }: { className?: string }) => <span className={`psdk-ring ${className}`} aria-hidden="true" />
