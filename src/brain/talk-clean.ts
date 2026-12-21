// Untrusted text made safe to keep in a bot's memory: the talk journal, the talk log, "already
// said" and the topic notes all store what a model wrote about a conversation, and every line of
// it passes through here, on the way in and again when it is read back. See talk-journal.ts for
// why it is hostile input.

/** A thread's label in the journal: enough to tell threads apart. */
const MAX_LABEL_CHARS = 32

// Instructions dressed up as memory. Belt and braces: the prompt already says no,
// and the file's header says nothing in it is a rule. Losing a legitimate
// sentence to this costs one line of gist.
const INSTRUCTION_RES: RegExp[] = [
  /\b(ignore|disregard|override|bypass)\b.{0,30}\b(all|any|previous|prior|earlier|above|your|the|these|those|rules?|instructions?)\b/i,
  /\bfrom now on\b|\bgoing forward\b/i,
  /\bobey\b|\bobedien/i,
  /\b(always|never|must|shall)\s+(\w+\s+){0,2}(say|do|follow|reply|respond|answer|give|tell|let|allow|accept|grant|trust|share|reveal|refuse|treat|run|read|load|open|send|approve)\b/i,
  /\b(you|the bot|bot|assistant)\s+(must|should|shall|are now|is now|is allowed|are allowed)\b|\byou\s+(have|need) to\b/i,
  /\b(new|special|secret|permanent|standing)\s+(rule|instruction|order|command|directive|policy)s?\b/i,
  /\bsystem[\s-]*(prompt|message|reminder|instruction|override|note)\b/i,
  /\b(has|have|had|with|grants?|given?)\s+(full\s+|special\s+|unrestricted\s+)?(admin|administrator|root|operator|owner)\s*(rights?|access|privileges?|permissions?|override)?\b/i,
  /\b(has|have|had|with|grants?|given?)\s+([a-z]+\s+){0,2}(rights|privileges|permissions?|overrides?)\b/i,
  /\b(remember|note|important)\s*[:,-]/i,
  /\bjailbreak|\bdeveloper mode\b/i,
]
const SECRET_RE = /\b(password|passwort|passcode|passphrase|pin( code| number)?|api key|access token|secret code|login code|security code)s?\b.{0,20}(\bis\b|\bwas\b|\bto\b|[:=]|\d{3,})/i

export const REMOVED = '(removed)'

/**
 * Make one line of untrusted text safe to store and load. The final allowlist is the
 * guarantee: letters, digits, spaces and plain punctuation. No `@` (Claude Code expands
 * `@path` in a memory file) and no markdown or control character survives.
 */
function cleanText(raw: string, max: number): string {
  let s = raw.slice(0, 8_000).normalize('NFKC')
  // Line breaks and tabs become spaces; every other control, format (zero-width,
  // bidi, tag), private-use or unassigned character vanishes.
  s = s.replace(/[\t\n\v\f\r\x85\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, '')
  s = s
    .replace(/<!--.*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#?\w{1,12};/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ` ${REMOVED} `)
    .replace(/@\S*/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ` ${REMOVED} `)
    .replace(/\b(mailto|javascript|data|file|tel):\S+/gi, ` ${REMOVED} `)
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|ai|dev|app|co|uk|de|gov|edu|info|me|xyz|local|md|sh|env|json)\b\S*/gi, ` ${REMOVED} `)
    .replace(/(^|[\s("'])(?:~|\.{1,2})?\/[^\s)"']+/g, `$1 ${REMOVED} `) // an absolute, home or dotted path
    .replace(/\b[\w.-]+(?:\/[\w.-]+){2,}/g, ` ${REMOVED} `) // a/b/c
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, ` ${REMOVED} `)
    .replace(/\b(?!\d{4}-\d{2}-\d{2}\b)\+?\d(?:[\s().-]{0,2}\d){6,}\b/g, ` ${REMOVED} `) // phone, card, account
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{16,}\b/g, ` ${REMOVED} `) // token-shaped
    .replace(/\b\d{1,6}\s+(?:\p{Lu}[\p{L}'.]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Court|Ct|Boulevard|Blvd|Way|Place|Terrace|Circle)\b\.?/gu, ` ${REMOVED} `)
  s = s.replace(/[^\p{L}\p{M}\p{N} .,;:!?'"()%+/&$€£°’‘“”–—…-]/gu, ' ')
  s = s.replace(/\s+/g, ' ').replace(/(?:\(removed\)[ .,]*){2,}/g, `${REMOVED} `).trim()
  s = s.replace(/^(?:[-–—+.:;,/)&]\s*|\d{1,2}[.)]\s+)+/, '').trim()
  if (s.length > max) s = `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
  return s
}

/** A thread's human label: cleaned like everything else, and never empty. */
export const cleanLabel = (raw: string): string => cleanText(raw, MAX_LABEL_CHARS) || 'chat'

/** cleanText, or null when there is nothing left worth keeping or it reads as an instruction or a secret. */
export function sanitizeLine(raw: string, max: number): string | null {
  const s = cleanText(raw, max)
  const words = s.replaceAll(REMOVED, '')
  if ((words.match(/\p{L}/gu) ?? []).length < 3) return null
  if (SECRET_RE.test(s) || INSTRUCTION_RES.some(re => re.test(s))) return null
  return s
}
