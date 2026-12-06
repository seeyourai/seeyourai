// CAPABILITY PROFILES — who may call which talk-SDK method. Pure, no DOM.
//
// Two profiles: 'owner' (the dashboard's talk page) and 'app' (a page of another app, over the
// talk SDK, docs/talk-sdk.md: talk and type, nothing of the host's). The profile
// decides which methods exist and what the page draws. Every SDK method asks
// refusal() first, so a disallowed call rejects with one sentence whoever made
// it. This is the ONE place that decision lives.

/** Every method of the talk SDK, by its dotted name. */
export const SDK_METHODS = [
  'info',
  'talk.start', 'talk.stop', 'talk.cancel', 'talk.autoSpeak', 'talk.replay',
  'live.start', 'live.stop', 'live.mute', 'live.hold', 'live.release', 'live.latch',
  'chat.send', 'chat.attach', 'chat.lines', 'chat.image', 'chat.react',
  'speak', 'hush',
  'voice.get', 'voice.set', 'voice.sample',
  'bots.list', 'bots.select',
] as const
export type SdkMethod = (typeof SDK_METHODS)[number]

export const isSdkMethod = (m: unknown): m is SdkMethod =>
  typeof m === 'string' && (SDK_METHODS as readonly string[]).includes(m)

export type ProfileName = 'owner' | 'app'

/**
 * UI-level capabilities a page reads with sdk.can() to decide what to draw.
 * They are not methods; the methods they imply are gated below.
 */
export type Capability =
  | 'typing'       // a text box (chat.send)
  | 'attach'       // picture staging + send with a caption (chat.attach)
  | 'pickBot'      // a picker over every bot (bots.select)
  | 'fullscreen'   // the full-screen overlay
  | 'history'      // the recent-lines list
  | 'voiceSettings'// the voice menu, pitch, speed, the higher-pitch preset
  | 'react'        // emoji reactions on messages (chat.react)
  | 'live'         // hands-free talk (live.start)
  | 'links'        // web addresses in messages are tappable links (new tab)

export interface Profile {
  name: ProfileName
  /** Methods this profile never has. */
  never: readonly SdkMethod[]
  caps: Readonly<Record<Capability, boolean>>
  /** A recording is cut off after this long. null = no limit. */
  maxRecordMs: number | null
}

export const PROFILES: Readonly<Record<ProfileName, Profile>> = {
  owner: {
    name: 'owner',
    never: [],
    caps: { typing: true, attach: true, pickBot: true, fullscreen: true, history: true, voiceSettings: true, react: true, live: true, links: true },
    maxRecordMs: null,
  },
  app: {
    name: 'app',
    never: ['chat.attach', 'chat.image', 'chat.react', 'bots.select', 'voice.set', 'voice.sample'],
    caps: { typing: true, attach: false, pickBot: false, fullscreen: false, history: true, voiceSettings: false, react: false, live: true, links: false },
    maxRecordMs: 60_000,
  },
}

/** Does this page have `cap`? */
export const hasCapability = (p: Profile, cap: Capability): boolean => p.caps[cap] === true

/** The capability a method needs, when it needs one. */
const NEEDS: Partial<Record<SdkMethod, Capability>> = {
  'chat.send': 'typing', 'chat.attach': 'attach', 'chat.react': 'react', 'bots.select': 'pickBot',
  'live.start': 'live', 'live.mute': 'live', 'live.hold': 'live', 'live.release': 'live', 'live.latch': 'live',
}

/** Why `method` is refused for this page, or null when it is allowed. */
export function refusal(p: Profile, method: string): string | null {
  if (!isSdkMethod(method)) return 'no such method'
  const cap = NEEDS[method]
  if (p.never.includes(method) || (cap && !hasCapability(p, cap))) return `${method} is not available on this page`
  return null
}

/** The error every refused SDK call rejects with. */
export class SdkRefused extends Error {
  constructor(message: string) { super(message); this.name = 'SdkRefused' }
}
