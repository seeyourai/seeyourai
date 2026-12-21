// Voice: turning speech into text and text into speech on this computer, for the Talk page and the phone app.
//
//   const voice = createVoiceService()
//   const heard = await voice.transcribe(audio, 'audio/wav')
//   const wav = await voice.speak('Hello')
//
// A person's voice goes to this computer and nowhere else. This file is all that other code may use; the program that puts the
// pieces together also uses ./app.ts (the routes, the command and the setup). tests/layers.test.ts keeps it that way.
// ./fake.ts is the same thing in memory, for tests of code that takes a `VoiceService`.

export { createVoiceService, MAX_AUDIO_BYTES, MAX_SPEAK_CHARS, readCappedBody, type SpeakOpts, VoiceError, type VoiceConfig, type VoiceDeps, type VoiceService } from './voice.ts'
export { botVoice, type BotVoice } from './bot-voice.ts'
export { ENV_SPEECH_MODEL, parseSpeechModel, readBotSpeechModel, SPEECH_MODELS, type SpeechModel } from './speech-model.ts'
export { speakable } from './speech-text.ts'
export { WavError, wavEnvelope } from './wav-envelope.ts'
