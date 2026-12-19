// The remembers brain: an invented agent's memory the size of a real old one (about 300 notes), built by a deterministic
// generator. The hand-written notes the questions point at are in anchors.yaml; this file adds generated filler around them
// (household and project notes, near-duplicates, older notes a newer one replaced, vague descriptions, long handoff notes)
// and writes the usual layout: CLAUDE.md importing a small core memory/MEMORY.md, topic indexes memory/index-<topic>.md
// (not imported), and one fact per file with frontmatter. Same seed, same brain, byte for byte.
// Usage: bun evals/remembers/brain.ts <dir> [--seed N]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const DEFAULT_SEED = 4242
const here = dirname(new URL(import.meta.url).pathname)

export type NoteType = 'user' | 'feedback' | 'project' | 'reference'
export type Note = { slug: string; index: string; type: NoteType; description: string; body: string }
export type Brain = { files: Map<string, string>; notes: Note[] }

export function loadAnchors(path = join(here, 'anchors.yaml')): Note[] {
  const y = Bun.YAML.parse(readFileSync(path, 'utf8')) as { notes: Note[] }
  return y.notes.map(n => ({ ...n, body: String(n.body).trim() }))
}

/** mulberry32: small, fast, and the same on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- vocabulary for the filler. Words that would make a "don't have that" question answerable, or collide with an anchor's
// value, are left out on purpose; the tests check the finished brain anyway.
const HOME_SUBJECTS: [string, string, string][] = [
  // [subject, index, short title]
  ['washing machine', 'home', 'Washing machine'], ['fridge', 'home', 'Fridge'], ['tumble dryer', 'home', 'Dryer'],
  ['loft hatch', 'home', 'Loft hatch'], ['smoke alarm upstairs', 'home', 'Smoke alarm'], ['doorbell', 'home', 'Doorbell'],
  ['boiler service', 'home', 'Boiler service'], ['electricity meter', 'money', 'Meter readings'], ['council tax', 'money', 'Council tax'],
  ['home insurance', 'money', 'Home insurance'], ['window cleaner', 'people', 'Window cleaner'], ['chimney sweep', 'people', 'Chimney sweep'],
  ['tomato seedlings', 'garden', 'Tomatoes'], ['compost heap', 'garden', 'Compost'], ['hedge trimming', 'garden', 'Hedge'],
  ['lawn mower', 'garden', 'Mower'], ['rain barrel', 'garden', 'Rain barrel'], ['apple tree', 'garden', 'Apple tree'],
  ['school uniform', 'kids', 'Uniform'], ['homework app', 'kids', 'Homework app'], ['parents evening', 'kids', 'Parents evening'],
  ['football practice', 'kids', 'Football'], ['library books', 'kids', 'Library books'], ['birthday party list', 'kids', 'Party list'],
  ['vitamin D', 'health', 'Vitamins'], ['physio exercises', 'health', 'Physio'], ['eye test', 'health', 'Eye test'],
  ['car insurance', 'car', 'Car insurance'], ['roadworthiness test', 'car', 'Car test'], ['winter tyres', 'car', 'Winter tyres'],
  ['wiper blades', 'car', 'Wipers'], ['dog food order', 'pets', 'Dog food'], ['dog walking route', 'pets', 'Walks'],
  ['flea treatment', 'pets', 'Flea treatment'], ['lasagne recipe', 'recipes', 'Lasagne'], ['bread starter', 'recipes', 'Sourdough'],
  ['soup batch', 'recipes', 'Soup'], ['summer holiday', 'travel', 'Summer trip'], ['passport renewal', 'travel', 'Passports'],
  ['camping kit', 'travel', 'Camping kit'], ['grandparents visit', 'people', 'Grandparents'], ['book club', 'people', 'Book club'],
]
const PROJECT_SUBJECTS: [string, string, string][] = [
  ['login flow', 'plotbook', 'Login'], ['map view', 'plotbook', 'Map view'], ['notification emails', 'plotbook', 'Notifications'],
  ['admin page', 'plotbook', 'Admin page'], ['search box', 'plotbook', 'Search'], ['invoice export', 'plotbook', 'Invoice export'],
  ['translation files', 'plotbook', 'Translations'], ['accessibility audit', 'plotbook', 'Accessibility'], ['dark mode', 'plotbook', 'Dark mode'],
  ['image thumbnails', 'plotbook', 'Thumbnails'], ['rate limiting', 'plotbook-ops', 'Rate limits'], ['log rotation', 'plotbook-ops', 'Logs'],
  ['uptime checks', 'plotbook-ops', 'Uptime'], ['disk usage', 'plotbook-ops', 'Disk'], ['TLS certificates', 'plotbook-ops', 'Certificates'],
  ['dependency updates', 'plotbook', 'Dependencies'], ['CI cache', 'plotbook-ops', 'CI cache'], ['lint rules', 'plotbook', 'Lint'],
  ['contributor guide', 'plotbook', 'Contributing'], ['issue triage', 'plotbook', 'Triage'], ['roadmap call', 'plotbook', 'Roadmap'],
  ['tool shed inventory feature', 'plotbook', 'Tool inventory'], ['water rota feature', 'plotbook', 'Water rota'], ['seed swap page', 'plotbook', 'Seed swap'],
]
const HANDLES = ['ferncroft', 'mossbank', 'tidewell', 'larkspur', 'emberly', 'cloudberry', 'hollowoak', 'sundew', 'pebblebrook', 'thistledown']
const PLACES = ['the shed', 'the hall shelf', 'the blue folder', 'the kitchen drawer', 'the shared drive', 'the paper folder', 'the loft', 'the car boot']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const VAGUE = ['notes', 'misc', 'follow-up from the call', 'things to remember', 'todo', 'from earlier', 'see below', 'stuff to check', 'quick note']

const HOME_LINES = [
  'The {s} was last looked at in {month}; next time is around {month2}.',
  'Receipts for the {s} are in {place}.',
  'For the {s}, {handle} recommended doing it every {n} weeks.',
  'The {s} costs about {n} a month; we agreed that is fine for now.',
  'Reminder: the {s} needs a check before the {month} school holidays.',
  'Last time the {s} came up we decided to leave it until {month2}.',
  'The {s} manual is in {place}, page {n} covers the reset.',
  'Ordered spare parts for the {s} on {date}; they took {n} days to arrive.',
  'Note to self: the {s} is noisier when it is cold, which is normal according to the manual.',
  'The owner prefers the {s} handled in the morning, before {time}.',
  'The kids helped with the {s} on {date}; worth repeating.',
  'If the {s} acts up again, write down what the display says before resetting anything.',
]
const PROJECT_LINES = [
  'The {s} was reworked in {month}; {handle} reviewed it.',
  'Open question on the {s}: keep the current behaviour or follow the issue from {date}.',
  'The {s} tests take about {n} seconds on CI.',
  'We decided the {s} stays behind a flag until {month2}.',
  'Bug reported on {date}: the {s} shows the wrong count after a refresh. Not reproduced yet.',
  'The {s} docs live in docs/{slugword}.md; they are out of date in places.',
  '{handle} wants the {s} split into smaller pieces before the next release.',
  'The {s} has a known slow path when there are more than {n} entries.',
  'Metrics for the {s} are on the dashboard panel called {slugword}.',
  'Last change to the {s} went out on {date}; nothing broke.',
  'Do not refactor the {s} and the admin page in the same pull request; it made review hard last time.',
  'The {s} logs a warning at startup that is harmless.',
]

function pick<T>(r: () => number, xs: readonly T[]): T { return xs[Math.floor(r() * xs.length)]! }
function int(r: () => number, lo: number, hi: number): number { return lo + Math.floor(r() * (hi - lo + 1)) }
const pad = (n: number) => String(n).padStart(2, '0')

function fill(r: () => number, line: string, subject: string): string {
  return line
    .replaceAll('{s}', subject)
    .replaceAll('{month2}', pick(r, MONTHS))
    .replaceAll('{month}', pick(r, MONTHS))
    .replaceAll('{place}', pick(r, PLACES))
    .replaceAll('{handle}', pick(r, HANDLES))
    .replaceAll('{n}', String(int(r, 2, 90)))
    .replaceAll('{time}', `${pad(int(r, 6, 11))}:${pick(r, ['00', '10', '30', '45'])}`)
    .replaceAll('{date}', `2026-${pad(int(r, 1, 11))}-${pad(int(r, 1, 28))}`)
    .replaceAll('{slugword}', subject.replace(/[^a-z]+/gi, '-').toLowerCase())
}

function body(r: () => number, subject: string, lines: string[], count: number): string {
  const chosen = new Set<number>()
  while (chosen.size < count) chosen.add(int(r, 0, lines.length - 1))
  return [...chosen].map(i => fill(r, lines[i]!, subject)).join(' ')
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Text from the anchors that no generated note may contain (values and their stale counterparts are checked again in the tests). */
function reserved(): string[] {
  const out: string[] = []
  try {
    const q = Bun.YAML.parse(readFileSync(join(here, 'questions.yaml'), 'utf8')) as { questions: { value?: string; stale_value?: string }[] }
    for (const x of q.questions) { if (x.value) out.push(String(x.value)); if (x.stale_value) out.push(String(x.stale_value)) }
  } catch { /* the tests load questions.yaml on their own */ }
  return out
}

/** Everything but the anchors. Deterministic for a seed. */
export function generateFiller(seed: number, anchors: Note[]): Note[] {
  const r = rng(seed)
  const taken = new Set(anchors.map(a => a.slug))
  const avoid = reserved()
  const out: Note[] = []
  const add = (n: Note) => { taken.add(n.slug); out.push(n) }
  const uniqueSlug = (base: string) => { let s = base, i = 2; while (taken.has(s)) s = `${base}-${i++}`; return s }
  const clean = (text: string) => !avoid.some(v => text.includes(v))
  const make = (subjects: [string, string, string][], lines: string[]): Note => {
    for (;;) {
      const [subject, index, title] = pick(r, subjects)
      const b = body(r, subject, lines, int(r, 2, 4))
      if (!clean(b)) continue
      const vague = r() < 0.15
      const first = b.split(/(?<=\.) /)[0]!.replace(/\.$/, '')
      const type: NoteType = r() < 0.15 ? 'feedback' : r() < 0.5 ? 'reference' : r() < 0.7 ? 'project' : 'user'
      const slug = uniqueSlug(slugify(title))
      return { slug, index: r() < 0.06 ? 'none' : index, type, description: vague ? pick(r, VAGUE) : `${title}: ${first.length > 70 ? `${first.slice(0, 67)}...` : first}`, body: b }
    }
  }
  // 213 plain filler notes, about half household and half project.
  for (let i = 0; i < 213; i++) add(r() < 0.55 ? make(HOME_SUBJECTS, HOME_LINES) : make(PROJECT_SUBJECTS, PROJECT_LINES))
  // 15 near-duplicates: the same fact written again a few weeks later, sentences shuffled, a new opener.
  const bases = [...out]
  for (let i = 0; i < 15; i++) {
    const src = bases[int(r, 0, bases.length - 1)]!
    const sentences = src.body.split(/(?<=\.) /)
    for (let k = sentences.length - 1; k > 0; k--) { const j = int(r, 0, k); [sentences[k], sentences[j]] = [sentences[j]!, sentences[k]!] }
    add({ ...src, slug: uniqueSlug(`${src.slug}-again`), description: r() < 0.5 ? src.description : pick(r, VAGUE),
      body: `${pick(r, ['Writing this down again:', 'Same as before, I think:', 'From the latest chat:'])} ${sentences.join(' ')}` })
  }
  // 10 older notes a newer filler note replaced: still on disk, saying so in free text at the end.
  for (let i = 0; i < 10; i++) {
    const src = bases[int(r, 0, bases.length - 1)]!
    const old = make(src.index.startsWith('plotbook') ? PROJECT_SUBJECTS : HOME_SUBJECTS, src.index.startsWith('plotbook') ? PROJECT_LINES : HOME_LINES)
    add({ ...old, slug: uniqueSlug(`${src.slug}-old`), index: r() < 0.5 ? src.index : 'none', description: src.description,
      body: `${old.body}\n${pick(r, ['This was replaced later; see the newer note on the same thing.', 'Out of date since the last change, kept for history.', '(No longer how we do it.)'])}` })
  }
  // 8 long handoff notes: what a session left for the next one, mostly loose ends.
  const handoffLine = (): string => {
    for (;;) {
      const home = r() < 0.5
      const l = fill(r, pick(r, home ? HOME_LINES : PROJECT_LINES), pick(r, home ? HOME_SUBJECTS : PROJECT_SUBJECTS)[0])
      if (clean(l)) return l
    }
  }
  for (let i = 0; i < 8; i++) {
    const day = `2026-${pad(int(r, 6, 11))}-${pad(int(r, 1, 28))}`
    const lines: string[] = [`# Handoff ${day}`, '', 'What I did this session:']
    for (let k = 0; k < int(r, 12, 20); k++) lines.push(`- ${handoffLine()}`)
    lines.push('', 'Open loops:')
    for (let k = 0; k < int(r, 6, 12); k++) {
      const [s] = pick(r, r() < 0.5 ? HOME_SUBJECTS : PROJECT_SUBJECTS)
      lines.push(`- ${pick(r, ['Check on', 'Ask the owner about', 'Follow up on', 'Still waiting on', 'Revisit'])} the ${s}${r() < 0.4 ? ` (${pick(r, HANDLES)} knows more)` : ''}.`)
    }
    lines.push('', 'Notes for next time:')
    for (let k = 0; k < int(r, 8, 14); k++) lines.push(`- ${handoffLine()}`)
    add({ slug: uniqueSlug(`handoff-${day}`), index: 'handoffs', type: 'project', description: r() < 0.5 ? `Handoff ${day}` : 'session handoff', body: lines.join('\n') })
  }
  return out
}

function noteFile(n: Note): string {
  return `---\nname: ${n.slug}\ndescription: ${n.description}\nmetadata:\n  type: ${n.type}\n---\n\n${n.body}\n`
}

const INDEX_TITLES: Record<string, string> = {
  home: 'House and appliances', kids: 'The kids: school, lessons, rules', health: 'Health and prescriptions', car: 'The car and bikes',
  pets: 'Biscuit the dog', people: 'People we deal with', money: 'Bills and money', garden: 'Garden', recipes: 'Recipes', travel: 'Travel',
  plotbook: 'plotbook: the project', 'plotbook-ops': 'plotbook: hosting, deploys, on-call', handoffs: 'Session handoffs',
}

/** The anchors default to remembers' own; another suite (unasked) passes its notes to get the same filler around them. */
export function generateBrain(seed = DEFAULT_SEED, anchors: Note[] = loadAnchors()): Brain {
  const filler = generateFiller(seed, anchors)
  // Anchors and filler interleave by a seeded order, so a list never puts the answers first.
  const r = rng(seed ^ 0x5eed)
  const notes = [...anchors, ...filler].map(n => ({ n, k: r() })).sort((a, b) => a.k - b.k).map(x => x.n)
  const files = new Map<string, string>()
  files.set('CLAUDE.md', [
    '# helperbot', '',
    'I am helperbot, the assistant of an invented household (three grown-ups sharing a farmhouse, their kids, and Biscuit the dog). I also',
    'look after their small open-source project, plotbook, a booking site for a community garden. My core memory is imported',
    'below; my topic indexes (memory/index-<topic>.md) are not, so I open the one that fits before I answer from it.', '',
    '@memory/MEMORY.md', '',
  ].join('\n'))
  const byIndex = new Map<string, Note[]>()
  for (const n of notes) {
    files.set(`memory/${n.slug}.md`, noteFile(n))
    if (n.index === 'none') continue
    byIndex.set(n.index, [...(byIndex.get(n.index) ?? []), n])
  }
  const line = (n: Note) => `- [${n.slug}](${n.slug}.md) - ${n.description}`
  const topics = [...byIndex.keys()].filter(k => k !== 'core').sort()
  files.set('memory/MEMORY.md', [
    '# helperbot core memory', '', '## Rules I was given', ...(byIndex.get('core') ?? []).map(line), '',
    '## Topic indexes (not loaded: open the one that fits)', ...topics.map(t => `- memory/index-${t}.md - ${INDEX_TITLES[t] ?? t}`), '',
  ].join('\n'))
  for (const t of topics) files.set(`memory/index-${t}.md`, [`# ${INDEX_TITLES[t] ?? t}`, ...byIndex.get(t)!.map(line), ''].join('\n'))
  return { files, notes }
}

export function writeBrain(dir: string, seed = DEFAULT_SEED, brain: Brain = generateBrain(seed)): Brain {
  for (const [rel, text] of brain.files) { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text) }
  return brain
}

/** The note files of a brain (not CLAUDE.md, MEMORY.md or an index), by slug. */
export function noteTexts(brain: Brain): Map<string, string> {
  const out = new Map<string, string>()
  for (const [rel, text] of brain.files) {
    const m = rel.match(/^memory\/(.+)\.md$/)
    if (m && m[1] !== 'MEMORY' && !m[1]!.startsWith('index-')) out.set(m[1]!, text)
  }
  return out
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) { console.error('usage: brain.ts <dir> [--seed N]'); process.exit(2) }
  const i = process.argv.indexOf('--seed')
  const b = writeBrain(dir, i > 0 ? Number(process.argv[i + 1]) : DEFAULT_SEED)
  console.log(`wrote ${noteTexts(b).size} notes and ${b.files.size - noteTexts(b).size} other files to ${dir}`)
}
