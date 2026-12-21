// Voice for /talk: what speech is installed, audio to text and text to audio, all
// through one voice service per server (voice/voice.ts).

import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { memberDeniedResponse, type RouteCtx } from '../access/index.ts'
import { botRefs } from '../agents/index.ts'
import { parseRemoteBot } from '../computers/index.ts'
import { appendSpeed, cleanSpeed, readSpeeds, SPEED_BOT, speedFile, speedReport } from './call-speed-log.ts'
import { readBotSpeechModel } from './speech-model.ts'
import { createSpeechSetup, type SpeechDeps, type SpeechSetup } from './speech-setup.ts'
import { MAX_AUDIO_BYTES, readCappedBody, VoiceError, type VoiceService } from './voice.ts'
import { errorText, knownBots } from '../commands/route-kit.ts'
import { no, NO_STORE, nostore } from '../lib/core/refusal.ts'

export interface VoiceOpts {
  seeyouraiHome?: string
  /** One per server: the whisper serializer has to be shared by every request. */
  voice: VoiceService
  /** The bots' names, for whisper's vocabulary hint (botNames()). */
  roster: () => Promise<string[]>
  /** This computer's version, kept with each call-speed turn. */
  version?: string
  now?: () => Date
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

export async function voiceRoutes(req: Request, url: URL, ctx: RouteCtx, o: VoiceOpts): Promise<Response | null> {
  // --- Voice for /talk (voice/voice.ts). After the enforcement block and not in
  // MACHINE_PATHS: transcription is the first half of driving a bot, so it gets
  // the same perimeter and login as /api/chat/*.
  //   GET  /api/voice                    what is installed
  //   POST /api/voice/transcribe?bot=<n> raw audio body -> { text, empty }
  //   POST /api/voice/speak              { text, voice?, pitch?, rate?, engine? } -> audio/wav
  //   GET  /api/voice/speed?bot=<n>      how fast Live turns were answered (voice/call-speed-log.ts)
  //   POST /api/voice/speed?bot=<n>      keep one turn ({ totalMs, heardMs, stages, replyId, surface })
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
        // A member's hint names only their own agents: the roster is the vocabulary whisper hears, and it must not list the others.
        const member = ctx.scope === 'member' ? new Set(ctx.person?.agents ?? []) : null
        if (member && (!bot || !member.has(bot))) return memberDeniedResponse()
        const local = (await o.roster()).filter(n => !member || member.has(n))
        const result = await o.voice.transcribe(audio, req.headers.get('content-type'), {
          ...(url.searchParams.get('early') === '1' ? { early: true, signal: req.signal } : {}),
          bot: hint,
          roster: remoteBot ? [remoteBot, ...local] : local,
          altModel: !remoteBot && !!bot && (await readBotSpeechModel((o.seeyouraiHome ?? defaultHarnessHome()), bot)) === 'alt',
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
      if (url.pathname === '/api/voice/speed') {
        // Timed on this computer's page, so kept on this computer, for a bot here or one elsewhere (<bot>@<host>).
        const bot = url.searchParams.get('bot') ?? ''
        if (!SPEED_BOT.test(bot)) return no('an agent name is needed (?bot=)', 400)
        if (!bot.includes('@') && !(await o.roster()).includes(bot)) return no(`unknown agent '${bot}' (unknown bot)`, 404)
        const file = speedFile((o.seeyouraiHome ?? defaultHarnessHome()), bot)
        if (req.method === 'GET') return Response.json(speedReport(await readSpeeds(file)), nostore)
        if (req.method !== 'POST') return Response.json({ error: 'GET or POST only' }, { status: 405 })
        const text = await req.text()
        if (text.length > 4096) return no('too big for one turn', 413)
        let raw: unknown = null
        try { raw = JSON.parse(text) } catch { /* below */ }
        const rec = cleanSpeed(raw)
        if (!rec) return no('not a turn', 400)
        await appendSpeed(file, rec, { ts: (o.now?.() ?? new Date()).toISOString(), v: o.version ?? 'unknown' })
        return Response.json({ ok: true }, nostore)
      }
      return Response.json({ error: `unknown voice path '${url.pathname}'` }, { status: 404 })
    } catch (err) {
      return fail(err)
    }
  }
  return null
}
