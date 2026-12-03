// Voice for /talk: what speech is installed, audio to text and text to audio, all
// through one voice service per server (lib/voice/voice.ts).

import { botRefs } from '../lib/bot/bot-roster.ts'
import { parseRemoteBot } from '../lib/channels/remote-bots.ts'
import { readBotSpeechModel } from '../lib/voice/speech-model.ts'
import { createSpeechSetup, type SpeechDeps, type SpeechSetup } from '../lib/voice/speech-setup.ts'
import { MAX_AUDIO_BYTES, readCappedBody, VoiceError, type VoiceService } from '../lib/voice/voice.ts'
import { defaultHome } from './chat.ts'
import { errorText, knownBots, no, NO_STORE, nostore, type RouteCtx } from './route-kit.ts'

export interface VoiceOpts {
  seeyouraiHome?: string
  /** One per server: the whisper serializer has to be shared by every request. */
  voice: VoiceService
  /** The bots' names, for whisper's vocabulary hint (botNames()). */
  roster: () => Promise<string[]>
}

/** Tried through the voice service the microphone uses. */
export const dashboardSpeech = (voice: VoiceService, deps: SpeechDeps = {}): SpeechSetup =>
  createSpeechSetup({ check: wav => voice.transcribe(wav, 'audio/wav', { vocab: 'caller' }), ...deps })

/**
 * Bot names for whisper's vocabulary hint, cached: the roster changes on the scale
 * of days and a press should not pay for a directory scan.
 */
export function botNames(o: { botsDir?: string; seeyouraiHome?: string }): () => Promise<string[]> {
  let rosterCache: { at: number; names: string[] } = { at: 0, names: [] }
  return async () => {
    if (Date.now() - rosterCache.at < 5 * 60_000) return rosterCache.names
    try {
      const names = (await botRefs(knownBots(o))).map(b => b.name)
      rosterCache = { at: Date.now(), names }
    } catch {
      rosterCache = { at: Date.now(), names: rosterCache.names }
    }
    return rosterCache.names
  }
}

export async function voiceRoutes(req: Request, url: URL, _ctx: RouteCtx, o: VoiceOpts): Promise<Response | null> {
  // --- Voice for /talk (lib/voice/voice.ts). After the enforcement block and not in
  // MACHINE_PATHS: transcription is the first half of driving a bot, so it gets
  // the same perimeter and login as /api/chat/*.
  //   GET  /api/voice                    what is installed
  //   POST /api/voice/transcribe?bot=<n> raw audio body -> { text, empty }
  //   POST /api/voice/speak              { text, voice?, pitch?, rate?, engine? } -> audio/wav
  if (url.pathname === '/api/voice' || url.pathname.startsWith('/api/voice/')) {
    const fail = (err: unknown): Response =>
      err instanceof VoiceError ? no(err.message, err.status, err.detail ?? {}) : no(errorText(err), 500)
    try {
      if (url.pathname === '/api/voice') {
        return Response.json({ ...o.voice.availability(), pending: o.voice.pending }, nostore)
      }
      if (url.pathname === '/api/voice/transcribe') {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const audio = await readCappedBody(req, MAX_AUDIO_BYTES)
        const bot = url.searchParams.get('bot')
        // A remote bot is transcribed here too; its host gets nothing. Whisper gets the
        // bare name as a hint and always the default model (SPEECH_MODEL is a local declaration).
        let remoteBot: string | null = null
        try { remoteBot = bot ? parseRemoteBot(bot)?.bot ?? null : null } catch { remoteBot = null }
        const hint = remoteBot ?? bot
        const local = await o.roster()
        const result = await o.voice.transcribe(audio, req.headers.get('content-type'), {
          ...(url.searchParams.get('early') === '1' ? { early: true, signal: req.signal } : {}),
          bot: hint,
          roster: remoteBot ? [remoteBot, ...local] : local,
          altModel: !remoteBot && !!bot && (await readBotSpeechModel(defaultHome(o.seeyouraiHome), bot)) === 'alt',
        })
        return Response.json(result, nostore)
      }
      if (url.pathname === '/api/voice/speak') {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; pitch?: number; rate?: number; engine?: string }
        const r = await o.voice.render(String(body.text ?? ''), {
          voice: typeof body.voice === 'string' ? body.voice : null,
          pitch: typeof body.pitch === 'number' ? body.pitch : undefined,
          rate: typeof body.rate === 'number' ? body.rate : undefined,
          ...(body.engine === 'piper' ? { engine: 'piper' as const } : {}),
        })
        const engineHeaders: Record<string, string> = { 'x-voice-engine': r.engine }
        if (r.fallback) engineHeaders['x-voice-fallback'] = r.fallback.replace(/[^\x20-\x7e]/g, '?').slice(0, 200)
        return new Response(r.wav, { headers: { 'content-type': 'audio/wav', ...engineHeaders, ...NO_STORE } })
      }
      return Response.json({ error: `unknown voice path '${url.pathname}'` }, { status: 404 })
    } catch (err) {
      return fail(err)
    }
  }
  return null
}
