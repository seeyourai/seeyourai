// Do two short notes say the same thing in different words? A plain word-set
// comparison, so that a list of notes does not fill up with rewordings of one.

const STOP = new Set(
  'a an the and or but so to of in on at for with from by as is are was were be been am it its this that these those they them their he him his she her i my me we our you your said says say told mentioned person really very lot lots much also still just some about who which'.split(' '),
)
/** Words that turn a statement round. Kept apart: what is left may still be about the same thing. */
const NEGATIVE = new Set('not no never longer anymore stopped quit used dont doesnt didnt isnt arent wasnt werent cant cannot wont hate hates hated dislike dislikes disliked without'.split(' '))
const LIKE = new Set('like likes liked love loves loved enjoy enjoys enjoyed adore adores fan fond interested favorite favourite prefer prefers hate hates hated dislike dislikes disliked'.split(' '))

function stem(w: string): string {
  const s = w.replace(/(?:ing|ed|es|s)$/, '')
  return (s.length >= 3 ? s : w).replace(/(?<=..)e$/, '')
}

interface Words {
  key: string
  set: Set<string>
  negative: boolean
}

function wordsOf(text: string): Words {
  const all = text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
  const set = new Set<string>()
  for (const w of all) {
    if (LIKE.has(w)) set.add('like')
    else if (!STOP.has(w) && !NEGATIVE.has(w)) set.add(stem(w))
  }
  return { key: all.join(' '), set, negative: all.some(w => NEGATIVE.has(w)) }
}

/**
 * `covered`: everything `a` says is in `b` (which says more). `same`: otherwise the
 * same thing, possibly changed or turned round, so the newer one should stand.
 */
export type Relation = 'different' | 'same' | 'covered'

export function relation(a: string, b: string): Relation {
  const x = wordsOf(a)
  const y = wordsOf(b)
  if (x.key === y.key) return 'same'
  let common = 0
  for (const w of x.set) if (y.set.has(w)) common++
  const smaller = Math.min(x.set.size, y.set.size)
  const union = x.set.size + y.set.size - common
  if (!common) return 'different'
  if (common === union) return 'same'
  if (smaller >= 2 && common === smaller) return x.set.size < y.set.size && x.negative === y.negative ? 'covered' : 'same'
  return common / union >= 0.7 ? 'same' : 'different'
}

/** Nothing but the small words differ. */
export function sameWords(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)]
  return x.key === y.key || (x.negative === y.negative && x.set.size > 0 && x.set.size === y.set.size && [...x.set].every(w => y.set.has(w)))
}

/** Everything `a` says, `b` says too (which may say more), and neither turns it round. */
export function containedIn(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)]
  return x.negative === y.negative && x.set.size > 0 && [...x.set].every(w => y.set.has(w))
}

/** Put a new note at the front of a newest-first list, in place of those it repeats. Of one that says less and one that says more, the fuller is kept. */
export function addNewest<T>(list: readonly T[], item: T, text: (t: T) => string, merge: (item: T, fuller: T) => T): T[] {
  let keep = item
  const rest: T[] = []
  for (const x of list) {
    const rel = relation(text(item), text(x))
    if (rel === 'different') rest.push(x)
    else if (rel === 'covered' && text(x).length > text(keep).length) keep = merge(item, x)
  }
  return [keep, ...rest]
}
