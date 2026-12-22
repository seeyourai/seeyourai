// BM25 text ranking, no dependencies. One copy: the remembers eval's baseline (evals/remembers/bm25.ts) and the
// brain link's note search (link/brain-link.ts) both use it. Rare words count more than common ones, and a long
// document's many matches are normalised by its length, so a short note that holds the words beats a long one that
// happens to mention them all.

// Common English words that carry no meaning for a search. Short on purpose.
const STOP = new Set(('a an and are as at be but by can do does for from get go got had has have how i if in into is it its just me my ' +
  'need no not now of on or our so that the their them then there they this to too up us was we what when where which who why will ' +
  'with you your one any some all again any back off out over still keep keeps much many more most very really should could would').split(' '))

/** Lowercase words of two or more letters or digits, without the stop words, in order (repeats kept). */
export function tokens(text: string): string[] {
  return (text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter(t => t.length > 1 && !STOP.has(t))
}

/** A document as its words, or as those words already counted (countTerms): a caller that keeps documents between searches counts once. */
export type Bm25Doc = { terms: string[] } | CountedTerms
export interface CountedTerms { tf: Pick<ReadonlyMap<string, number>, 'get' | 'has'>; length: number }

export function countTerms(terms: readonly string[]): { tf: ReadonlyMap<string, number>; length: number } {
  const tf = new Map<string, number>()
  for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1)
  return { tf, length: terms.length }
}

/** One score per document, in the documents' order (0 when no query word is in it). */
export function bm25Scores(docs: readonly Bm25Doc[], query: string, k1 = 1.2, b = 0.75): number[] {
  const q = [...new Set(tokens(query))]
  if (!q.length || !docs.length) return docs.map(() => 0)
  const counted = docs.map(d => ('tf' in d ? d : countTerms(d.terms)))
  const avg = counted.reduce((a, d) => a + d.length, 0) / docs.length || 1
  const idf = q.map(t => {
    const n = counted.reduce((a, d) => a + (d.tf.has(t) ? 1 : 0), 0)
    return Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))
  })
  return counted.map(d => {
    let s = 0
    q.forEach((t, i) => {
      const f = d.tf.get(t)
      if (f) s += idf[i]! * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avg)))
    })
    return s
  })
}
