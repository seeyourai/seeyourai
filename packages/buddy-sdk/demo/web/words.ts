// A browser voice (speechSynthesis) gives no audio, only a `boundary` event as each word starts.
// This turns one word into a short mouth timeline: a loudness envelope with a rise and fall per
// syllable, and the viseme for each syllable's vowel, so the demo can feed the buddy the word the
// voice is saying right now. Pure: no DOM, no clock (tests/buddy-sdk-words.test.ts).

import type { SpeechEnvelope, Viseme } from '../../src/index.ts';

/** One word's mouth: `envelope` for brain.envelope(), and the viseme for each of its windows. */
export interface WordMouth { envelope: SpeechEnvelope; visemes: Viseme[] }

/** The word that starts at `charIndex` (a boundary event's), trimmed of punctuation. */
export function wordAt(text: string, charIndex: number, charLength?: number): string {
  const rest = text.slice(Math.max(0, charIndex));
  const raw = charLength && charLength > 0 ? rest.slice(0, charLength) : (rest.match(/^\S+/)?.[0] ?? '');
  return raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** The mouth for a spelled vowel group: ee in "see", oo in "too", a in "cat", and so on. */
export function visemeOf(vowels: string): Viseme {
  const v = vowels.toLowerCase();
  if (/^(ee|ea|ie|ai|ay|ei|ey)/.test(v)) return 'ee';
  if (/^(oo|ou|ow|ew|u)/.test(v)) return 'ou';
  if (v[0] === 'a') return 'aa';
  if (v[0] === 'o') return 'oh';
  if (v[0] === 'e') return 'ee';
  return 'ih'; // i, y
}

/** How loud each mouth peaks: wide vowels louder than narrow ones. */
const PEAK: Record<Viseme, number> = { aa: 0.95, oh: 0.85, ou: 0.7, ih: 0.65, ee: 0.6, rest: 0 };

/**
 * The mouth timeline for `word` spoken at `rate` (the utterance's rate, 1 = normal): one pulse
 * per syllable (a vowel group), about 200 ms each at rate 1, longer for longer words, then shut.
 * Each pulse varies a little with its letters, so a word never looks like a metronome.
 */
export function wordMouth(word: string, rate = 1, windowMs = 20): WordMouth {
  const w = word.toLowerCase();
  const groups = w.match(/[aeiouy]+/g) ?? (/[\p{L}\p{N}]/u.test(w) ? ['a'] : []);
  const envelope: number[] = [];
  const visemes: Viseme[] = [];
  if (!groups.length) return { envelope: { windowMs, envelope }, visemes };
  const per = (150 + 12 * Math.min(8, w.length / groups.length)) / Math.max(0.1, rate);
  groups.forEach((g, s) => {
    const vis = visemeOf(g);
    const jitter = ((w.charCodeAt(s % w.length) * 7 + s * 13) % 10) / 100; // 0..0.09, the same every time
    const peak = PEAK[vis] - jitter;
    const n = Math.max(2, Math.round((per * (0.9 + jitter)) / windowMs));
    for (let i = 0; i < n; i++) { envelope.push(peak * Math.sin(Math.PI * ((i + 0.5) / n))); visemes.push(vis); }
  });
  envelope.push(0); visemes.push('rest'); // shut at the end of the word
  return { envelope: { windowMs, envelope }, visemes };
}
