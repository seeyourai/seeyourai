// Reading a reviewer's verdict, and keeping it through the masking of its words. Pure: job-store.ts and job-helper.ts use it.
// Masking can take whole lines (a key block, a value on the next line), and with them what the reviewer said.

export type Verdict = 'ship' | 'fix' | 'owner'

const VERDICT_LINE = /^(?:#{1,6}[ \t]+)?[*_`]*VERDICT[*_`]*:[*_`]*[ \t]*[*_`]*(SHIP|FIX FIRST|OWNER DECIDES)[*_`]*$/i
/** A line that begins with the word, whatever stands before it (marks, a list sign or number, a table bar, a tag, unseen characters). */
const startsVerdict = (line: string): boolean => /^[^\p{L}]*verdict/iu.test(line.normalize('NFKC').replace(/<[^<>]*>/g, '').replace(/\p{Cf}/gu, ''))
/** "Final verdict: FIX FIRST", "My verdict is owner decides": up to three words before it, and not a SHIP. It may not be passed over beside a SHIP line. */
const saysNoShip = (line: string): boolean => /^[^\p{L}]*(?:[\p{L}'’]+[^\p{L}]+){1,3}verdict\b[^\p{L}]*(?:is\b[^\p{L}]*)?(?:fix first|owner decides)\b/iu.test(line.normalize('NFKC').replace(/<[^<>]*>/g, '').replace(/\p{Cf}/gu, ''))

/**
 * The verdict in a reviewer's final words. It is a whole line, `VERDICT: ...`, with nothing but marks like ** around it. When there
 * are several the strictest stands. Any other line that starts with the word makes it NO verdict: what it meant to say is not
 * guessed. A blockquote line is somebody else's words and is passed over, and a SHIP in a code block does not count. null = none.
 */
export function verdictOf(result: string | undefined): Verdict | null {
  const found = new Set<Verdict>()
  let fence = ''
  for (const raw of (result ?? '').split(/\r\n|[\r\n\v\f\u2028\u2029\u0085]/)) {
    if (/^\s*(?:(?:[-+*]|\d+[.)])\s+)*>/.test(raw)) continue
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(raw)
    if (f && !fence) fence = f[1]!
    else if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]!.trim()) fence = ''
    if (saysNoShip(raw)) return null
    if (!startsVerdict(raw)) continue
    const m = VERDICT_LINE.exec(raw.trim())
    if (!m) return null
    const v = ({ 'SHIP': 'ship', 'FIX FIRST': 'fix', 'OWNER DECIDES': 'owner' } as const)[m[1]!.toUpperCase() as 'SHIP']
    if (v !== 'ship' || !(fence || /^(?: {4}| {0,3}\t)/.test(raw))) found.add(v)
  }
  return found.has('owner') ? 'owner' : found.has('fix') ? 'fix' : found.has('ship') ? 'ship' : null
}

/**
 * What the words said before masking, carried beside the masked ones: only when masking changed what they say. It can only
 * forbid a SHIP ('none') or be stricter.
 */
export type CarriedVerdict = 'none' | 'fix' | 'owner'

export function carriedVerdict(raw: string, masked: string): CarriedVerdict | undefined {
  const said = verdictOf(raw)
  // "No verdict" and an unreadable verdict line both read as null: they differ in what a SHIP said after them would be.
  const next = (t: string) => verdictOf(`${t}\n\nVERDICT: SHIP`)
  return said === verdictOf(masked) && next(raw) === next(masked) ? undefined : said === 'fix' || said === 'owner' ? said : 'none'
}

/** The strictest of several. Anything else a worker sends is nothing. */
export function strictestCarried(...all: unknown[]): CarriedVerdict | undefined {
  return (['owner', 'fix', 'none'] as const).find(v => all.includes(v))
}

/** The verdict of masked words with what was carried beside them: never SHIP when the two differ. */
export function withCarried(read: Verdict | null, carried: CarriedVerdict | undefined): Verdict | null {
  if (!carried) return read
  return read === 'owner' || carried === 'owner' ? 'owner' : read === 'fix' || carried === 'fix' ? 'fix' : null
}
