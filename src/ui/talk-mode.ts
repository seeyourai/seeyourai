// Which view the talk page opens in. Pure, so a test can reach it.

export type TalkMode = 'talk' | 'chat'

/** The view to open in: chat when this page has no microphone (plain http, or a browser
 *  without recording), so the page leads with what works; else the one last chosen, or talk. */
export function initialTalkMode(stored: string | null | undefined, mic: boolean): TalkMode {
  if (!mic) return 'chat'
  return stored === 'chat' ? 'chat' : 'talk'
}
