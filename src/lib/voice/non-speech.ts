// Whisper writes SOMETHING for every clip, words or not. On a cough, a breath or silence it
// gives an annotation ("(coughs)", "[BLANK_AUDIO]"), a filler ("Ahem."), or a stock phrase it
// learned from video captions ("Thank you.", "Thanks for watching!"). Sent on, the bot has to
// decide to ignore it. These helpers decide here, before anything is sent.
//
// whisper-cli gives no per-segment no-speech probability or average log-probability (its
// -ojf JSON has only a probability per token), and it already applies its own no-speech
// threshold (-nth) inside, so the text is all there is to judge.

/** Whisper's notes about sound that is not speech: [BLANK_AUDIO], [Music], (coughs), *cough*, ♪. */
const ANNOTATION = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫♬]+/g

/** The transcript without whisper's annotations: "(coughs) What time is it?" -> "What time is it?" */
export function stripAnnotations(text: string): string {
  return text.replace(ANNOTATION, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Whole utterances whisper makes up on silence or noise. Only ever matched against the WHOLE
 * utterance (case and punctuation ignored), so "thank you for the reminder" still goes through.
 */
const HALLUCINATIONS = new Set([
  'you', // its most common output on silence
  'so', 'the', // one-word fill on noise
  'okay', 'ok', // what it makes of plain noise
  'bye', // trailing silence at the end of a clip
  'thank you', 'thanks', // the end of a captioned video, which is what silence looks like to it
  'thanks for watching', 'thank you for watching', 'please subscribe', // the same captions
  'you know', // fill on a breath
])

/** One filler word, however long it is held: ahem, hmm, mm, uh, um, huh, ah, oh. */
const FILLER = /^(a+h+e+m+|h+m+|m+|u+h+|u+m+|h+u+h+|a+h+|o+h+)$/

/** Real answers that the length floor below would drop. ("Yeah", "I don't know" are long enough.) */
const SHORT_ANSWERS = new Set(['no', 'hi', 'me', 'us', 'go', 'up', 'on', 'a', 'b', 'c', 'd'])

/** Lower case, letters and digits only, one space between words. */
const normalise = (t: string): string =>
  t.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** True when a transcript has no words worth sending: a cough, a breath, silence. */
export function isNonSpeech(text: string): boolean {
  const bare = normalise(stripAnnotations(String(text ?? '')))
  if (!bare) return true // empty, annotations only, or punctuation only ("…", "-")
  if (/\d/.test(bare) || SHORT_ANSWERS.has(bare)) return false // "56." is an answer
  if (bare.split(' ').every(w => FILLER.test(w))) return true // "Ahem." "Um, uh."
  return bare.length < 3 || HALLUCINATIONS.has(bare)
}
