// The browser half of the talk SDK on the dashboard: the SDK's dom-base.ts (the microphone, the
// two voices, localStorage) with the dashboard's own HTTP (api.ts). The SDK's sdk.ts is pure;
// dom-base.ts and this are the only files that touch the DOM on its behalf.

import { api } from './api.ts'
import { browserDeps, createDomSpeech } from '../../packages/talk-sdk/src/browser/dom-base.ts'
import { clipEnvelope } from '../../packages/talk-sdk/src/browser/dom-envelope.ts'
import { SdkRefused } from '../../packages/talk-sdk/src/browser/profiles.ts'
import type { SpeechOutputs } from '../../packages/talk-sdk/src/browser/speaker.ts'
import type { PageSdkOptions, Transport } from '../../packages/talk-sdk/src/browser/sdk.ts'

/** One piece in the host's voice, over the dashboard's /api/voice/speak. */
const apiRender: SpeechOutputs['render'] = async (text, prefs, o) => {
  const r = await api.speak(text, { voice: prefs.voice || undefined, pitch: prefs.pitch, rate: prefs.rate, engine: o.engine ?? undefined }, o.signal)
  // Not waited for: it is there when it is there.
  return { ...r, envelope: clipEnvelope(r.clip) }
}

/** The page's voice outputs (dom-base.ts), with the dashboard's host voice. */
export const domSpeech = (): SpeechOutputs => createDomSpeech(apiRender)

/** Fetch a picture with the page's cookies. */
async function fetchPicture(url: string, what: string): Promise<Blob> {
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) throw new SdkRefused(res.status === 404 ? `no such ${what}` : `could not load the ${what} (${res.status})`)
  const type = res.headers.get('content-type') ?? ''
  if (!type.startsWith('image/')) throw new SdkRefused(`not a ${what}`)
  return res.blob()
}

export function apiTransport(): Transport {
  return {
    transcribe: (audio, bot, o) => api.transcribe(audio, bot, o),
    chatSend: (bot, thread, text, replyTo) => api.chatSend(bot, thread, text, replyTo),
    chatAttach: (bot, thread, files, caption, replyTo) => api.chatAttach(bot, thread, files as File[], caption, replyTo),
    chatReact: (bot, thread, id, emoji, remove) => api.chatReact(bot, thread, id, emoji, remove),
    saveSpeed: (bot, rec) => api.saveSpeed(bot, rec),
    chatImage: (bot, name) => fetchPicture(`/api/chat/${encodeURIComponent(bot)}/attachments/${encodeURIComponent(name)}`, 'picture'),
  }
}

/** Everything createPageSDK needs from a real browser. */
export function domDeps(): Omit<PageSdkOptions, 'profile' | 'bot' | 'callbacks'> {
  return browserDeps({ transport: apiTransport(), render: apiRender })
}
