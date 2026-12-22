// The SDK and conversation for a dashboard chat or the call provider. Idle chat follows the selected bot;
// an active call keeps its own bot and connection across route changes.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from './api.ts'
import { usePoll } from './hooks.ts'
import { callThread } from './call-session.ts'
import { useChatThread } from './useChatThread.ts'
import type { ChatHistory } from './components/ChatThread.tsx'
import { THREAD, type ChatLine } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { domDeps } from './talk-dom.ts'
import { NO_VOICE_HOST, type VoiceHost } from '../../packages/talk-sdk/src/browser/prefs.ts'
import type { ProfileName } from '../../packages/talk-sdk/src/browser/profiles.ts'
import { createPageSDK, type PageSDK, type SdkBot, type SdkCallbacks, type SdkHost, type SdkState } from '../../packages/talk-sdk/src/browser/sdk.ts'
import type { VoiceAvailability } from './api.ts'

export interface UsePageSdkOptions<B extends SdkBot> extends Omit<SdkCallbacks, 'refreshThread'> {
  profile: ProfileName
  bot: string | null
  /** The roster this page may show. */
  bots?: readonly B[]
  /** False while the thread is on the page but not in sight: nothing in it counts as read. */
  viewing?: boolean
}

export interface PageSdkHandle<B extends SdkBot> {
  sdk: PageSDK<B>
  host: SdkHost<B>
  state: SdkState
  /** The raw thread (for ChatThread, which draws pictures and audio). */
  lines: ChatLine[]
  live: boolean
  /** Older history of the thread, for ChatThread's `history`. */
  chatHistory: ChatHistory
  loadUntil: (id: string) => Promise<boolean>
  refreshThread: () => void
  threadError: string | null
  /** GET /api/voice, for the parts of the page that explain what is missing. */
  avail: VoiceAvailability | null
  /** Ask the host again now. */
  reloadAvail: () => void
}

function voiceHostOf(a: VoiceAvailability | null | undefined): VoiceHost {
  if (!a) return NO_VOICE_HOST
  return {
    ok: !!a.speak?.ok,
    kokoroOk: !!a.speak?.engines?.kokoro?.ok,
    defaultVoice: a.speak?.voice ?? '',
    voices: Array.isArray(a.speak?.voices) ? a.speak.voices : [],
    // A host older than Kokoro reports no engines: then speak.ok IS Piper.
    piperOk: a.speak?.engines ? !!a.speak.engines.piper?.ok : !!a.speak?.ok,
    early: a.transcribe?.early === true,
  }
}

export function usePageSDK<B extends SdkBot = SdkBot>(o: UsePageSdkOptions<B>): PageSdkHandle<B> {
  const [{ sdk, host }] = useState(() => createPageSDK<B>({ ...domDeps(), profile: o.profile, bot: o.bot }))
  useEffect(() => () => host.dispose(), [host])
  const state = useSyncExternalStore(sdk.subscribe, sdk.getState, sdk.getState)
  const thread = callThread(state, o.bot)

  // Callbacks: always the latest, without re-creating anything.
  const cbRef = useRef(o)
  cbRef.current = o

  // The bot first, so the thread's lines below are never read against the old bot.
  useEffect(() => { host.setBot(thread.bot) }, [host, thread.bot])

  const { lines, live, error, refresh, setReactions, more, loadingEarlier, earlierFailed, loadEarlier, loadUntil, seenAt } = useChatThread(thread.bot, THREAD, true, { inCall: thread.inCall, viewing: o.viewing !== false && o.bot === thread.bot })
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  host.setCallbacks({
    onReply: () => cbRef.current.onReply?.(),
    onSelectBot: b => cbRef.current.onSelectBot?.(b),
    refreshThread: () => refreshRef.current(),
    onReactions: (id, reactions) => setReactions(id, reactions),
  })
  useEffect(() => { host.setLines(lines) }, [host, lines])

  const avail = usePoll(() => api.voice(), 60_000)
  useEffect(() => { host.setVoiceHost(voiceHostOf(avail.data)) }, [host, avail.data])

  useEffect(() => { host.setBots(o.bots ?? []) }, [host, o.bots])

  // Hidden or closing: end any recording and hand the mic back at once (Android gives it to one app at a time).
  useEffect(() => {
    // (Live talk begun with keepWhenHidden — an app call holds the mic — goes on in the background.)
    const onHide = () => { if (document.hidden && !host.keepsWhenHidden()) host.hidden() }
    const onPageHide = () => host.hidden()
    document.addEventListener('visibilitychange', onHide)
    addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      removeEventListener('pagehide', onPageHide)
    }
  }, [host])

  return { sdk, host, state, lines, live, chatHistory: { more, loading: loadingEarlier, failed: earlierFailed, load: loadEarlier, seenAt }, loadUntil, refreshThread: refresh, threadError: error, avail: avail.data, reloadAvail: avail.reload }
}
