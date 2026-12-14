// The kind of a piece of work: one word from a short fixed list. A card carries it as an ordinary label (the first label
// that is a kind); jobs, clones and usage lines store it at the time of the work. No kind = unlabeled: always allowed, never guessed.
// Usage groups by it (lib/bot/board-usage-report.ts, `board usage --by kind`).

export const WORK_KINDS = ['feature', 'bug', 'ui', 'design', 'review', 'upkeep', 'docs', 'chat'] as const
export type WorkKind = (typeof WORK_KINDS)[number]

export const KIND_LABELS: Record<WorkKind, string> = { feature: 'Feature', bug: 'Bug fix', ui: 'UI', design: 'Design', review: 'Review', upkeep: 'Upkeep', docs: 'Docs', chat: 'Chat' }

/** Other words for a kind (after case and plurals are normalised). */
const ALIASES: Record<string, WorkKind> = {
  bugfix: 'bug', fix: 'bug', bugs: 'bug', 'bug-fix': 'bug', hotfix: 'bug',
  frontend: 'ui', 'front-end': 'ui', ux: 'ui',
  research: 'design',
  release: 'upkeep', ops: 'upkeep', test: 'upkeep', tests: 'upkeep', maintenance: 'upkeep',
  doc: 'docs', documentation: 'docs',
  features: 'feature', reviews: 'review', designs: 'design',
}

/** The kind a word names, or null. Case and a trailing "s" are ignored. */
export function normalizeKind(word: string | null | undefined): WorkKind | null {
  const w = (word ?? '').trim().toLowerCase()
  if (!w) return null
  if ((WORK_KINDS as readonly string[]).includes(w)) return w as WorkKind
  if (ALIASES[w]) return ALIASES[w]!
  const plain = w.replace(/s$/, '')
  if ((WORK_KINDS as readonly string[]).includes(plain)) return plain as WorkKind
  return ALIASES[plain] ?? null
}

/** The card's kind: its first label that is a kind (topic labels such as `usage` are not kinds). Null = unlabeled. */
export function kindOfLabels(labels: readonly string[] | undefined): WorkKind | null {
  for (const l of labels ?? []) { const k = normalizeKind(l); if (k) return k }
  return null
}

/** The labels with the card's kind set to `kind`: any earlier kind label is replaced, every other label is kept. */
export function withKind(labels: readonly string[], kind: WorkKind): string[] {
  const out: string[] = []
  let put = false
  for (const l of labels) {
    if (normalizeKind(l)) { if (!put) { out.push(kind); put = true } } else out.push(l)
  }
  if (!put) out.push(kind)
  return out
}

/** `--kind K`: the kind, or an error that lists the kinds. */
export function parseKindFlag(v: string): WorkKind {
  const k = normalizeKind(v)
  if (!k) throw new Error(`'${v}' is not a kind of work: use ${WORK_KINDS.join(', ')}`)
  return k
}

export const KINDS_HINT = `hint: give the card a kind with --kind (${WORK_KINDS.join(', ')}) so usage can say what each kind of work costs.`

/**
 * The card ids a sub-agent's description names, and the kind when it starts with "ABC-12 review: …".
 * Returns ids and a kind only; the rest of the text is never kept. The caller keeps ids that are on its board.
 */
export function parseSubagentTag(description: string): { cards: string[]; kind: WorkKind | null } | null {
  const cards = [...new Set([...description.matchAll(/(?<![\w-])[A-Za-z][A-Za-z0-9]{0,15}-\d{1,9}(?![\w-])/g)].map(m => m[0]))].slice(0, 20)
  if (!cards.length) return null
  const lead = /^\s*[A-Za-z][A-Za-z0-9]{0,15}-\d{1,9}[\s:,\-–]*([A-Za-z][A-Za-z-]*)/.exec(description)
  return { cards, kind: normalizeKind(lead?.[1]) }
}
