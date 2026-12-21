// The same voice service, in memory: for a test of code that takes a `VoiceService`. tests/voice-door.test.ts runs one set of tests
// against this and the real one (with its programs stubbed), so a test that passes with the fake means something.

import { isNonSpeech } from './non-speech.ts'
import { MAX_AUDIO_BYTES, sanitizeTranscript, VoiceError, voiceAvailability, type SpeakOpts, type VoiceConfig, type VoiceService } from './voice.ts'

const CONFIG: VoiceConfig = {
  ffmpeg: '/fake/ffmpeg', whisper: '/fake/whisper', model: '/fake/model.bin', threads: 1, promptOverride: null,
  piper: '/fake/piper', piperVoices: '/fake/voices', piperVoice: 'fake-voice',
}

export interface FakeVoice extends VoiceService {
  /** Every clip heard, oldest first: its size and the options it came with. */
  heard: { bytes: number; opts: unknown }[]
  /** Every text spoken, oldest first. */
  spoken: { text: string; opts: SpeakOpts | undefined }[]
}

/**
 * `hears` are what the next clips say, one each; a clip after the last one hears nothing. `ready: false` is a computer where speech is
 * not set up, as for real: both ways fail with a 503.
 */
export function fakeVoice(o: { hears?: string[]; ready?: boolean } = {}): FakeVoice {
  const queue = [...(o.hears ?? [])]
  const exists = () => o.ready !== false
  const heard: FakeVoice['heard'] = []
  const spoken: FakeVoice['spoken'] = []

  const render: VoiceService['render'] = async (text, opts) => {
    const say = text.trim()
    if (!say) throw new VoiceError('text required', 400)
    const avail = voiceAvailability(CONFIG, exists)
    if (!avail.speak.ok) throw new VoiceError('local speech is not set up on this computer', 503, { missing: avail.speak.missing })
    spoken.push({ text: say, opts })
    return { wav: new Uint8Array(8000), engine: 'piper' }
  }

  return {
    heard,
    spoken,
    config: CONFIG,
    availability: () => voiceAvailability(CONFIG, exists),
    pending: 0,
    close: async () => {},
    render,
    speak: async (text, opts) => (await render(text, opts)).wav,
    async transcribe(audio, _contentType, opts) {
      if (audio.byteLength > MAX_AUDIO_BYTES) throw new VoiceError(`audio is ${Math.round(audio.byteLength / 1e6)}MB; the limit is ${MAX_AUDIO_BYTES / 1e6}MB`, 413)
      if (audio.byteLength < 1024) throw new VoiceError('no audio (the recording was empty)', 400)
      const avail = voiceAvailability(CONFIG, exists)
      if (!avail.transcribe.ok) throw new VoiceError('local transcription is not set up on this computer', 503, { missing: avail.transcribe.missing })
      heard.push({ bytes: audio.byteLength, opts })
      const text = sanitizeTranscript(queue.shift() ?? '')
      return !text || isNonSpeech(text) ? { text: '', empty: true, reason: 'nothing-heard', ms: 0 } : { text, empty: false, ms: 0 }
    },
  }
}
