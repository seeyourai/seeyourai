// The learning review: the route's shape (queued, held, accepted mix; growth log merge; who sees held text) and the page's
// rows, labels, empty state and which api each button calls. Static markup, not a browser.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createJobMail } from '../src/workers/job-mail.ts'
import { brainChangeRoutes } from '../src/brain-care/changes-routes.ts'
import { saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { growthFile, type GrowthEntry } from '../src/brain/teach.ts'
import { firstLine, learnedRows, reviewRows } from '../src/brain/learning-review.ts'
import { writeDigest } from '../src/brain/learning-digest.ts'
import { boldParts, RewriteDecision, revisionLine, DayByDay, RewriteAsk, generalizingText, LearnedRowView, dayCounts, DigestCard, dayGist, dayLabel, fallbackSummary, fromLabel, summaryItem, groupDays, kindLabel, noteParts, reviewHandlers, ReviewRowView, sourceWords, wholeKey } from '../src/ui/components/LearningReview.tsx'
import { AskBox } from '../src/ui/brain/AskChanges.tsx'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const LOCAL = { access: 'full', via: 'loopback' } as never
const REMOTE = { access: 'full', via: 'tailnet' } as never

const NOW = 1_800_000_000_000
const rec = (id: string, o: Partial<ChangeRecord>): ChangeRecord => ({
  id, agent: 'helperbot', kind: 'note', name: 'a-note', op: 'add', content: '---\nname: a-note\n---\n\nUse tabs.\n', base: 'unknown', source: 'job:j-1',
  worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted', ...o,
})

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-review-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\nBOT_LEARN_AUTO=off\n`)
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const get = async (ctx: unknown, path = '/api/brain-changes/review?bot=helperbot') => {
    const url = new URL(`http://127.0.0.1:4300${path}`)
    const res = await brainChangeRoutes(new Request(url.href, { headers: { host: '127.0.0.1:4300' } }), url, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => false })
    return { status: res.status, body: await res.json() as Record<string, any> }
  }
  return { home, get }
}

describe('GET /api/brain-changes/review', () => {
  test('a mix of queued, held and accepted, newest first, with the growth log merged', async () => {
    const { home, get } = await setup()
    await saveChange(home, rec('c-00000001', { kind: 'instructions', name: 'taught', content: 'Answer in one line.', why: 'you asked', trigger: 'owner:/learn', source: 'owner', createdAt: NOW - 1000 }))
    await saveChange(home, rec('c-00000002', { name: 'dream-fact-1', source: 'telegram:#1 2026-12-15', createdAt: NOW - 500 }))
    await saveChange(home, rec('c-00000003', { name: 'dream-fact-2', source: 'mail:mail1', outside: 'dream', state: 'quarantined', trust: 'untrusted', createdAt: NOW }))
    await saveChange(home, rec('c-00000004', { state: 'accepted', decidedAt: NOW - 2000, createdAt: NOW - 5000 }))
    await saveChange(home, rec('c-00000005', { state: 'declined', createdAt: NOW - 100 }))
    const g: GrowthEntry = { t: NOW - 9000, agent: 'helperbot', kind: 'instructions', file: 'CLAUDE.md', change: 'c-00000009', event: 'accepted', before: '## Taught\n\n- Use short words.', after: '## Taught\n\n- Be kind.\n- Use short words.', trigger: 'owner:/learn', source: 'owner' }
    await mkdir(join(growthFile(home, 'helperbot'), '..'), { recursive: true })
    await appendFile(growthFile(home, 'helperbot'), JSON.stringify(g) + '\n')
    const r = await get(OWNER)
    expect(r.status).toBe(200)
    expect(r.body.canReadHeld).toBe(true)
    expect(r.body.review.map((x: any) => x.id)).toEqual(['c-00000003', 'c-00000002', 'c-00000001'])
    const [held, dream, rule] = r.body.review
    expect(held).toMatchObject({ state: 'quarantined', trigger: 'dream-outside', why: '', source: 'mail:mail1', text: 'Use tabs.' })
    // A dream's citation is where it came from, not a reason: no Why line, the From line words it.
    expect(dream).toMatchObject({ trigger: 'dream-owner', why: '', source: 'telegram:#1 2026-12-15' })
    expect(rule).toMatchObject({ kind: 'instructions', text: 'Answer in one line.', why: 'you asked', trigger: 'owner:/learn' })
    expect(r.body.learned.map((x: any) => [x.id, x.text])).toEqual([['c-00000004', 'Use tabs.'], ['c-00000009', 'Be kind.']])
  })

  test('digest: today\'s message when there is one, null otherwise or when it is for another day', async () => {
    const { home, get } = await setup()
    expect((await get(OWNER)).body.digest).toBeNull()
    const d = new Date(NOW)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    writeDigest(home, 'helperbot', { day: '2020-01-01', text: 'old', at: NOW - 1, lines: 1 })
    expect((await get(OWNER)).body.digest).toBeNull()
    writeDigest(home, 'helperbot', { day, text: 'I now close at **2pm** on Saturdays.', at: NOW, lines: 2 })
    expect((await get(OWNER)).body.digest).toEqual({ day, text: 'I now close at **2pm** on Saturdays.', at: NOW })
    const y = new Date(NOW); y.setDate(y.getDate() - 1)
    const prev = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
    writeDigest(home, 'helperbot', { day: prev, text: 'yesterday', at: NOW - 86_400_000, lines: 1 })
    expect((await get(OWNER)).body.digests.map((x: { day: string }) => x.day)).toEqual([day, prev])
  })

  test('the agent on this computer gets the rows but not the held text; a remote caller is refused', async () => {
    const { home, get } = await setup()
    await saveChange(home, rec('c-00000003', { name: 'dream-fact-2', source: 'mail:mail1', outside: 'dream', state: 'quarantined', trust: 'untrusted' }))
    await saveChange(home, rec('c-00000001', { name: 'plain' }))
    const r = await get(LOCAL)
    expect(r.status).toBe(200)
    expect(r.body.canReadHeld).toBe(false)
    const h = r.body.review.find((x: any) => x.id === 'c-00000003')
    expect(h.text).toBeNull()
    expect(h.why).toBe('')
    expect(r.body.review.find((x: any) => x.id === 'c-00000001').text).toBe('Use tabs.')
    expect((await get(REMOTE)).status).toBe(403)
    expect((await get(OWNER, '/api/brain-changes/review')).status).toBe(400)
  })
})

describe('learning-review helpers', () => {
  test('firstLine skips front matter and caps; an undo reads Undid', () => {
    expect(firstLine('---\nname: x\n---\n\nHello there\nmore')).toBe('Hello there')
    expect(firstLine('x'.repeat(400)).length).toBe(300)
    const rows = learnedRows([rec('c-00000001', { kind: 'instructions', content: 'Be kind.', state: 'accepted', undoes: 'c-00000002', trigger: 'undo' })], [])
    expect(rows[0]).toMatchObject({ how: 'undone', undoes: 'c-00000002', text: 'Undid c-00000002: Be kind.' })
    expect(reviewRows([rec('c-00000001', { state: 'accepted' })], true)).toEqual([])
  })
})

describe('LearningReview page parts', () => {
  const row = (o: object) => ({ id: 'c-00000001', kind: 'note', state: 'queued', name: 'n', text: 'Use tabs.', why: 'seen twice', trigger: 'job', source: 'job:j-1', outside: null, createdAt: NOW, ...o }) as never
  const html = (r: object, extra: object = {}) => renderToStaticMarkup(createElement(ReviewRowView, { row: row(r), now: NOW + 3_600_000, ...extra }))

  test('labels and buttons per kind', () => {
    expect(kindLabel(row({ kind: 'instructions' }))).toBe('Rule')
    expect(kindLabel(row({}))).toBe('Memory note')
    expect(kindLabel(row({ state: 'quarantined' }))).toBe('Held: from outside')
    expect(kindLabel(row({ kind: 'skill' }))).toBe('Skill')
    const skill = html({ kind: 'skill', name: 'drawing-logos', text: 'drawing-logos: Use when drawing a logo', why: '3 of my notes are about logo: [[logo-a]], [[logo-b]], [[logo-c]]', trigger: 'dream-skill', source: 'dream:memory' }, { onReadAll: () => {} })
    expect(skill).toContain('New skill proposed')
    expect(skill).toContain('drawing-logos: Use when drawing a logo')
    expect(skill).toContain('From: dreaming, from your agent&#x27;s own notes')
    expect(skill).toContain('data-testid="review-read-all"')
    const note = html({})
    expect(note).toContain('Use tabs.')
    expect(note).toContain('Why: seen twice')
    expect(note).toContain('From: job j-1')
    expect(note).toContain('1h ago')
    expect(note).toContain('data-testid="review-accept"')
    expect(note).toContain('data-testid="review-decline"')
    const held = html({ state: 'quarantined', trigger: 'dream-outside', source: '' })
    expect(held).toContain('data-testid="review-keep"')
    expect(held).toContain('data-testid="review-drop"')
    expect(held).toContain('dreaming, from outside input')
    expect(html({ state: 'quarantined', trigger: 'dream-outside', source: 'mail:mail7' })).toContain('From: dreaming, from a mail (outside input)')
    expect(held).toContain('Read all of it before you keep it')
    expect(html({ state: 'quarantined', text: null, why: '' }, { canRead: false })).not.toContain('review-keep')
    expect(fromLabel({ trigger: 'owner:/learn', source: 'owner' })).toBe('you, with /learn')
  })

  test('buttons call the handlers given for that kind', () => {
    const calls: string[] = []
    const el = createElement(ReviewRowView, { row: row({}), onAccept: () => calls.push('accept'), onDecline: () => calls.push('decline') })
    const tree = (ReviewRowView as any)({ row: row({}), onAccept: () => calls.push('accept'), onDecline: () => calls.push('decline'), onKeep: () => calls.push('keep'), onDrop: () => calls.push('drop') })
    expect(el).toBeTruthy()
    const buttons: any[] = []
    const walk = (n: any): void => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.props?.['data-testid']?.startsWith?.('review-') && n.props.onClick) buttons.push(n); walk(n.props?.children) }
    walk(tree)
    buttons.forEach(b => b.props.onClick())
    expect(calls).toEqual(['decline', 'accept'])
    const heldCalls: string[] = []
    const heldTree = (ReviewRowView as any)({ row: row({ state: 'quarantined' }), onAccept: () => heldCalls.push('accept'), onKeep: () => heldCalls.push('keep'), onDrop: () => heldCalls.push('drop') })
    buttons.length = 0; walk(heldTree); buttons.forEach(b => b.props.onClick())
    expect(heldCalls).toEqual(['drop', 'keep'])
  })

  test('a note shows a preview and Read all; held text is kept only once all of it is read, hidden characters spelled out', () => {
    const preview = html({}, { onReadAll: () => {} })
    expect(preview).toContain('data-testid="review-read-all"')
    expect(html({ kind: 'instructions' }, { onReadAll: () => {} })).not.toContain('review-read-all')
    const unread = html({ state: 'quarantined' }, { onReadAll: () => {} })
    expect(unread).toMatch(/<button[^>]*disabled=""[^>]*data-testid="review-keep"/)
    const read = html({ state: 'quarantined' }, { full: 'Line one.\nCall at 5pm\u202e2pm', onReadAll: () => {} })
    expect(read).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="review-keep"/)
    expect(read).not.toContain('review-read-all')
    expect(read).not.toContain('\u202e')
    expect(read).toContain('Line one.')
  })

})

describe('words a person can read', () => {
  test('a dream citation becomes where and when', () => {
    expect(sourceWords('web:main#a1 2026-12-01')).toBe('your web chat, 12-01')
    expect(sourceWords('mail:mail7')).toBe('a mail')
    expect(sourceWords('telegram:#4 2026-12-02, telegram:#5 2026-12-02')).toBe('your Telegram chat, 12-02 and more')
    expect(sourceWords('')).toBe('')
    expect(fromLabel({ trigger: 'dream-owner', source: 'web:main#a1 2026-12-01' })).toBe('dreaming, from your web chat, 12-01')
  })

  test('a note shows its name as a title and hides its header lines', () => {
    expect(noteParts('---\nname: Supplier lead times\ndescription: How long\n---\nOrders take 5 days.')).toEqual({ title: 'Supplier lead times', body: 'Orders take 5 days.' })
    expect(noteParts('Just a line.')).toEqual({ title: null, body: 'Just a line.' })
  })
})

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime()
const NOW_PAGE = at(16, 9, 30)
const lr = (o: object) => ({ id: 'c-00000001', kind: 'note', text: 'Shop opens at 7.', from: 'dream-owner', source: 'web:main#m-1 2026-12-15', how: 'accepted', why: '', at: at(16, 9, 12), auto: true, flaggable: true, ...o }) as never

describe('the digest card', () => {
  const agentRows = [lr({ id: 'c-00000001', text: 'Saturdays close at 2pm.' }), lr({ id: 'c-00000002', kind: 'instructions', text: 'Quote cakes with a deposit.', from: 'owner:/learn', source: 'owner' })]
  const decision = createElement(ReviewRowView, { row: { id: 'c-00000009', kind: 'note', state: 'quarantined', name: 'n', text: 'Lead times.', why: '', trigger: 'dream-outside', source: 'mail:m7', outside: 'dream', createdAt: NOW_PAGE - 3_600_000 } as never, now: NOW_PAGE })
  const card = (extra: object = {}, kids: unknown = decision) => renderToStaticMarkup(createElement(DigestCard, { agent: 'helperbot', digest: null, learned: agentRows, review: [{} as never], now: NOW_PAGE, ...extra }, kids as never))

  test('the agent\'s own summary with only **bold** marked up, three tiles, and the decisions inside the card', () => {
    const out = card({ digest: { day: '2026-12-16', text: 'Saturdays close at **2pm**. <img src=x onerror=alert(1)>', at: at(16, 9, 12) } })
    expect(out).toContain('data-source="agent"')
    expect(out).toContain('<strong class="font-semibold text-foreground">2pm</strong>')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
    expect(out).toContain('What I learned today')
    expect(out).toContain('Wed 12-16 · updated')
    expect(out).toMatch(/data-testid="stat-saved"[^>]*><div[^>]*>2<\/div>/)
    expect(out).toMatch(/data-testid="stat-rules"[^>]*><div[^>]*>1<\/div>/)
    expect(out).toMatch(/data-testid="stat-need"[^>]*><div class="[^"]*text-primary[^"]*">1<\/div>/)
    expect(out).toContain('1 thing I didn&#x27;t save on my own:')
    const inside = out.slice(out.indexOf('data-testid="digest-decisions"'))
    expect(inside).toContain('data-testid="review-row"')
    expect(inside).toContain('From a mail · held')
    expect(inside).toContain('Outside text.')
  })

  test('a digest for another day is not shown as today\'s: the page builds its own line', () => {
    const out = card({ digest: { day: '2026-12-15', text: 'Yesterday I learned something.', at: at(15, 9, 12) } })
    expect(out).toContain('data-source="page"')
    expect(out).not.toContain('Yesterday I learned something')
    expect(card({ digest: { day: '2026-12-16', text: 'Today I learned something.', at: at(16, 9, 12) } })).toContain('data-source="agent"')
  })

  test('with no digest the page builds one line itself; with no decisions the sub-section is gone', () => {
    const out = card({ review: [] }, null)
    expect(out).toContain('data-source="page"')
    expect(out).toContain('Today I saved 2 things: Saturdays close at 2pm; Quote cakes with a deposit.')
    expect(out).not.toContain('digest-decisions')
    expect(out).toMatch(/data-testid="stat-need"[^>]*><div class="[^"]*"[^>]*>0<\/div>/)
    expect(out).not.toMatch(/data-testid="stat-need"[^>]*><div class="[^"]*text-primary/)
    expect(fallbackSummary([])).toBe('I have not saved anything today.')
  })

  test('the plain summary keeps each line short: first line only, cut at a word, at most 3, then how many more', () => {
    const long = 'Checked against the source today for the bakery order tool and the delivery calendar, both projects agree on the cutoff'
    expect(summaryItem('Short line.')).toBe('Short line')
    expect(summaryItem('First line.\nA second line that should not show')).toBe('First line')
    const cut = summaryItem(long)
    expect(cut.length).toBeLessThanOrEqual(81)
    expect(cut.endsWith('…')).toBe(true)
    expect(long.startsWith(cut.slice(0, -1))).toBe(true)
    expect(long[cut.length - 1]).toBe(' ')
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `c-${i}`, kind: 'note', text: i === 0 ? long : `Line ${i}.`, from: 'dream-owner', source: '', how: 'accepted', why: '', at: 0, auto: true, flaggable: true }))
    const s = fallbackSummary(rows as never)
    expect(s).toContain('Today I saved 5 things: ')
    expect(s).toContain('; and 2 more.')
    expect(s).not.toContain('Line 3')
    expect(s.length).toBeLessThan(200)
    expect(boldParts('a **b** c')).toEqual([{ text: 'a ', bold: false }, { text: 'b', bold: true }, { text: ' c', bold: false }])
  })
})

describe('day by day', () => {
  const rows = [
    lr({ id: 'c-00000001', text: 'Saturdays close at 2pm.', at: at(16, 9, 12) }),
    lr({ id: 'c-00000002', kind: 'instructions', text: 'Quote cakes with a deposit.', from: 'owner:/learn', source: 'owner', why: 'two cakes clashed', at: at(16, 8, 0) }),
    lr({ id: 'c-00000003', text: 'Closed Mondays in January.', flagged: true, flaggedAt: at(15, 18, 40), flaggable: false, restorable: true, at: at(15, 10, 0) }),
    lr({ id: 'c-00000004', text: 'Van is in the shop.', at: at(15, 9, 0) }),
    lr({ id: 'c-00000005', text: 'Holiday menu is set.', at: at(14, 9, 0) }),
    lr({ id: 'c-00000006', text: 'New card reader.', at: at(13, 9, 0) }),
    lr({ id: 'c-00000007', text: 'Staff schedule changed.', at: at(12, 9, 0) }),
  ]
  const out = renderToStaticMarkup(createElement(DayByDay, { rows, now: NOW_PAGE }))

  test('one card per day, newest first, the first three days; Earlier days shows the rest', () => {
    expect(out.match(/data-testid="learned-day-card"/g)?.length).toBe(3)
    expect(out.match(/data-testid="learned-day-name">([^<]*)</g)).toEqual(['data-testid="learned-day-name">Today<', 'data-testid="learned-day-name">Yesterday<', 'data-testid="learned-day-name">Mon 12-14<'])
    expect(out).toContain('data-testid="learned-earlier"')
    expect(dayLabel('2026-12-16', '2026-12-16')).toBe('Today')
    expect(dayLabel('2026-12-15', '2026-12-16')).toBe('Yesterday')
    expect(dayLabel('2026-12-14', '2026-12-16')).toBe('Mon 12-14')
    expect(groupDays(rows).map(g => g.rows.length)).toEqual([2, 2, 1, 1, 1])
  })

  test('today is open with rules and notes in two groups; the others are closed; counts and gist in the header', () => {
    expect(out.match(/data-testid="learned-group">([^<]*)</g)).toEqual(['data-testid="learned-group">Rules I follow now<', 'data-testid="learned-group">Things I&#x27;ll remember<'])
    expect(out.match(/data-testid="learned-row"/g)?.length).toBe(2)
    expect(out).toContain('You taught me with /learn · two cakes clashed')
    expect(out).toContain('From your web chat, 12-15')
    expect(out).toContain('2 saved')
    expect(out).toContain('1 saved · 1 taken back')
    expect(dayCounts(rows.slice(2, 4))).toBe('1 saved · 1 taken back')
    expect(dayGist([lr({ text: 'A very long line that goes on and on and on.' })])).toBe('A very long line that goes on…')
    expect(dayGist([lr({ text: 'Out of stock until the supplier ships again.' })])).toBe('Out of stock until the…')
    expect(dayGist([lr({ text: 'Supercalifragilisticexpialidocious' })])).toBe('Supercalifragilisticexpialidocious')
    expect(dayGist(rows.slice(0, 2))).toBe('Saturdays close at 2pm, Quote cakes with a deposit')
  })

  test('a rule from the owner\'s own words: the words, and Undo', () => {
    const row = renderToStaticMarkup(createElement(LearnedRowView, { r: lr({ kind: 'instructions', text: 'Short first.', from: 'agent', auto: true, flaggable: true, said: { text: 'keep it <b>short</b>', at: 1 } }) }))
    expect(row).toContain('From your own words')
    expect(row).toContain('You said: “keep it &lt;b&gt;short&lt;/b&gt;”')
    expect(row).toMatch(/data-testid="learned-flag">Undo</)
    expect(renderToStaticMarkup(createElement(LearnedRowView, { r: lr({ from: 'agent', kind: 'instructions', auto: false }) }))).toContain('My idea, you accepted it')
  })

  test('Flag on a live row, Restore on a taken-back one (struck through, with when)', () => {
    expect(out.match(/data-testid="learned-flag"/g)?.length).toBe(2)
    const all = renderToStaticMarkup(createElement(DayByDay, { rows: rows.slice(2, 4), now: at(15, 12) }))
    expect(all).toContain('data-testid="learned-restore"')
    expect(all).toMatch(/line-through[^>]*data-testid="learned-text">Closed Mondays in January\./)
    expect(all).toContain('You took this back at')
    expect(all.match(/data-testid="learned-flag"/g)?.length).toBe(1)
    expect(all).not.toContain('↶')
    expect(all).toMatch(/bg-muted text-dim[^>]*data-testid="learned-chip">[RN]</)
  })

  test('few days: no Earlier days button; none at all says so', () => {
    expect(renderToStaticMarkup(createElement(DayByDay, { rows: rows.slice(0, 2), now: NOW_PAGE }))).not.toContain('learned-earlier')
    expect(renderToStaticMarkup(createElement(DayByDay, { rows: [], now: NOW_PAGE }))).toContain('Nothing learned yet.')
  })
})

describe('Rewrite (page parts)', () => {
  const rr = (o: object) => ({ id: 'c-00000001', kind: 'note', state: 'queued', name: 'n', text: 'Use tabs.', why: '', trigger: 'job', source: 'job:j-1', outside: null, createdAt: NOW, ...o }) as never
  test('a waiting row says why it waits', () => { expect(view({ waits: 'It is about money.' })).toContain('Waits because: It is about money.') })
  const view = (o: object, extra: object = {}) => renderToStaticMarkup(createElement(ReviewRowView, { row: rr(o), now: NOW, ...extra }))

  test('a waiting line has no Rewrite… button; it has Ask for changes, for the agent that made it, unless a rewrite is under way', () => {
    const ask = { askTo: 'helperbot', onAsk: async () => {} }
    const out = view({ askable: { version: 'v' } }, ask)
    expect(out).toContain('data-testid="review-ask"')
    expect(out).toContain('Ask for changes')
    expect(out).not.toContain('Rewrite…')
    expect(view({}, ask)).not.toContain('review-ask')
    const pending = view({ generalizing: { card: 'HELP-4' } }, ask)
    expect(pending).toContain('Rewriting… (card HELP-4)')
    expect(pending).not.toContain('review-ask')
    expect(generalizingText({ card: 'HELP-4' })).toBe('Rewriting… (card HELP-4)')
  })

  test('what was asked, and the new version with before and after, on the same row; the words are text, never markup', () => {
    const ask = { askTo: 'helperbot', onAsk: async () => {} }
    const asked = view({ askable: { version: 'v' }, asked: { words: 'Say <b>less</b>', at: NOW } }, ask)
    expect(asked).toContain('You asked for changes')
    expect(asked).toContain('Say &lt;b&gt;less&lt;/b&gt;')
    expect(asked).toContain('Ask again')
    expect(asked).toContain('data-testid="review-accept"')
    const revised = view({ askable: { version: 'w' }, text: 'Use spaces.', revised: { number: 2, at: NOW, before: 'Use tabs.', after: 'Use spaces.', asked: 'Not tabs' } }, ask)
    for (const w of ['New version', 'You asked:', 'Not tabs', 'Use tabs.', 'Use spaces.', 'data-testid="review-accept"', 'data-testid="review-decline"']) expect(revised).toContain(w)
  })

  test('a text that was opened is not shown for a newer version: the words on the row are the ones a yes saves', async () => {
    const was = globalThis.fetch
    const full: Record<string, string> = {}
    const read = async (row: never, change: object) => {
      globalThis.fetch = (async () => Response.json({ change })) as never
      let done: Promise<unknown> = Promise.resolve()
      reviewHandlers('helperbot', row, async (_id, run) => { done = run(); await done }, (id, content, version) => { full[wholeKey(id, version)] = content }).onReadAll()
      await done
    }
    const drawn = (o: object) => { const row = rr(o) as { id: string; revised?: { number: number } }; return view(o, { full: full[wholeKey(row.id, row.revised?.number)], onReadAll: () => {} }) }
    const second = { text: 'New start', revised: { number: 2, at: NOW, before: 'Old start', after: 'New start', asked: null } }
    try {
      await read(rr({ text: 'Old start' }), { content: 'Old start and the old rest.' })
      expect(drawn({ text: 'Old start' })).toContain('the old rest')
      expect(drawn(second)).not.toContain('the old rest')
      expect(drawn(second)).toContain('review-read-all')
      await read(rr(second), { content: 'New start and the new rest.', revised: { n: 2 } })
      expect(drawn(second)).toContain('the new rest')
    } finally { globalThis.fetch = was }
  })

  test('the box is empty until the owner types, and says who it goes to', () => {
    const box = renderToStaticMarkup(createElement(AskBox, { agent: 'helperbot', onSend: () => {}, onCancel: () => {} }))
    expect(box).toMatch(/<textarea[^>]*placeholder="Say it in your own words"[^>]*><\/textarea>/)
    expect(box).toContain('Send to helperbot')
    expect(box).toMatch(/<button[^>]*disabled[^>]*>Send to helperbot/)
  })

  test('the rewrite card: "Rewritten as you asked", Before struck and muted, After, Decline and Accept (also for held text)', () => {
    const out = view({ trigger: 'generalize', source: 'generalize:HELP-4', text: 'Check the tree before pushing.', generalizes: { of: 'c-00000009', before: 'The pre-push check for PR 42 found notes.tmp.' } })
    expect(out).toContain('Rewritten as you asked')
    expect(out).toMatch(/line-through[^>]*data-testid="review-before"[^>]*>.*The pre-push check for PR 42 found notes\.tmp\./)
    expect(out).toContain('After')
    expect(out).toContain('Check the tree before pushing.')
    expect(out).toContain('data-testid="review-accept"')
    expect(out).toContain('data-testid="review-decline"')
    expect(out).not.toContain('review-generalize')
    const held = view({ state: 'quarantined', trigger: 'generalize', outside: 'mail', text: 'Call at 5pm\u202e2pm.', generalizes: { of: 'c-00000009', before: 'Old.' } })
    expect(held).toContain('data-testid="review-accept"')
    expect(held).not.toContain('review-keep')
    expect(held).not.toContain('\u202e')
    expect(view({ generalizes: { of: 'c-00000009', before: null } })).not.toContain('review-before')
    // Outside text the owner cannot read (sign-in off): no Accept or Decline, like a held card.
    const blind = renderToStaticMarkup(createElement(ReviewRowView, { row: { id: 'c-00000009', kind: 'note', state: 'quarantined', name: 'n', text: null, why: '', trigger: 'generalize', source: 'generalize:HELP-4', outside: 'mail', createdAt: NOW_PAGE, generalizes: { of: 'c-00000008', before: null } } as never, now: NOW_PAGE, canRead: false }))
    expect(blind).not.toContain('review-accept')
    expect(blind).not.toContain('review-decline')
  })

  test('a Day-by-day row has Rewrite… under its text, not on a taken-back row; pending shows the card', () => {
    const l = (o: object) => ({ id: 'c-00000001', kind: 'note', text: 'Shop opens at 7.', from: 'dream-owner', source: '', how: 'accepted', why: '', at: NOW_PAGE, flaggable: true, ...o }) as never
    const live = renderToStaticMarkup(createElement(LearnedRowView, { r: l({ generalizable: true }) }))
    expect(live).toContain('data-testid="learned-generalize"')
    expect(live.indexOf('learned-generalize')).toBeLessThan(live.indexOf('learned-flag'))
    expect(renderToStaticMarkup(createElement(LearnedRowView, { r: l({}) }))).not.toContain('learned-generalize')
    const back = renderToStaticMarkup(createElement(LearnedRowView, { r: l({ generalizable: true, flagged: true, flaggable: false, restorable: true }) }))
    expect(back).not.toContain('learned-generalize')
    const pending = renderToStaticMarkup(createElement(LearnedRowView, { r: l({ generalizing: { card: 'HELP-4' } }) }))
    expect(pending).toContain('Rewriting… (card HELP-4)')
    expect(pending).not.toContain('data-testid="learned-generalize"')
    expect(fromLabel({ trigger: 'generalize', source: '' })).toBe('a rewrite you asked for')
  })
})

describe('Change it… (page parts)', () => {
  const rw = (g: object = {}, o: object = {}) => ({ id: 'c-00000001', kind: 'note', state: 'queued', name: 'n', text: 'Latest text.', why: '', trigger: 'generalize', source: 'generalize:HELP-4', outside: null, createdAt: NOW, generalizes: { of: 'c-00000009', before: 'The original.', rev: 2, asks: ['Shorter.', 'Add an example.'], earlier: ['First try.'], ...g }, ...o }) as never
  const view = (row: never, extra: object = {}) => renderToStaticMarkup(createElement(ReviewRowView, { row, now: NOW, ...extra }))

  test('revision 2: original struck, latest After, the requests line, earlier revisions, and three buttons', () => {
    const out = view(rw())
    expect(out).toMatch(/line-through[^>]*data-testid="review-before"[^>]*>.*The original\./)
    expect(out).toContain('Latest text.')
    expect(out).toContain('Revision 2 · your requests: Shorter.; Add an example.')
    expect(out).toContain('Earlier revisions (1)')
    for (const id of ['review-decline', 'review-change', 'review-accept']) expect(out).toContain(`data-testid="${id}"`)
    expect(out.indexOf('review-decline')).toBeLessThan(out.indexOf('review-change'))
    expect(out.indexOf('review-change')).toBeLessThan(out.indexOf('review-accept'))
    expect(out).not.toContain('review-change-box')
  })

  test('revision 1 has no revision line; the box is closed until Change it… is tapped, and opens with a send button', () => {
    expect(view(rw({ rev: 1, asks: undefined, earlier: undefined }))).not.toContain('review-revision')
    const open = view(rw(), { reviseOpen: true })
    expect(open).toContain('What should change?')
    expect(open).toContain('data-testid="review-change-send"')
    expect(open).toContain('data-testid="review-change-cancel"')
  })

  test('while the Steward works: it says so, and Accept and Change it… are off', () => {
    const out = view(rw({}, { generalizing: { card: 'HELP-9' } }))
    expect(out).toContain('The Steward is revising it… (card HELP-9)')
    expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="review-change"/)
    expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="review-accept"/)
    expect(out.slice(out.indexOf('<button', out.indexOf('review-generalizing')), out.indexOf('data-testid="review-decline"'))).not.toContain('disabled=""')
  })

  test('Change it… hands the typed request to the handler', () => {
    const calls: string[] = []
    const tree = (RewriteDecision as any)
    // Render the pieces' wiring through the row: the handler is passed down untouched.
    const row = (ReviewRowView as any)({ row: rw(), onRevise: (a: string) => calls.push(a) })
    const found: any[] = []
    const walk = (n: any): void => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.type === tree) found.push(n); walk(n.props?.children) }
    walk(row)
    found[0].props.onChange('Shorter please')
    expect(calls).toEqual(['Shorter please'])
    expect(revisionLine({ rev: 1 })).toBeNull()
  })

  test('Rewrite… and Flag are real (outline) buttons, not link-looking text', () => {
    const rewrite = renderToStaticMarkup(createElement(RewriteAsk, { testid: 'x' }))
    expect(rewrite).toContain('data-testid="x"')
    expect(rewrite).not.toMatch(/underline|p-0 /)
    const flag = renderToStaticMarkup(createElement(LearnedRowView, { r: { id: 'c-1', kind: 'note', text: 't', from: 'agent', how: 'accepted', why: '', at: NOW, flaggable: true } as never }))
    expect(flag).toMatch(/border[^"]*"[^>]*data-testid="learned-flag"|data-testid="learned-flag"[^>]*border/)
  })
})

describe('the Memory tab: held notes from the agent\'s own jobs', () => {
  test('not counted in "need you": one folded line, shut', () => {
    const held = { id: 'c-00000001', kind: 'note', state: 'quarantined', name: 'n', text: 'Use tabs.', why: '', trigger: 'job', source: 'job:j-1', outside: 'agent', sorts: true, createdAt: 1 }
    const html = renderToStaticMarkup(createElement(DigestCard, { agent: 'helperbot', digest: null, learned: [], review: [held, { ...held, id: 'c-00000002' }] as never, now: 2, sorting: 'FOLDED-ROWS' }))
    expect(html).toContain('2 notes</strong> your agent can sort itself')
    expect(html).not.toContain('FOLDED-ROWS')
    expect(html).not.toContain('digest-decisions')
  })
})

describe('the held list: what the nightly read set aside is one closed fold', () => {
  const rows = (n: number, o: object = {}) => Array.from({ length: n }, (_, i) => ({ id: `c-0000001${i}`, kind: 'note', state: 'quarantined', name: 'n', text: 'x', why: '', trigger: 'dream-outside', source: 'mail:m1', outside: 'dream', lapses: 14, createdAt: NOW, ...o }))
  const draw = (review: object[]) => renderToStaticMarkup(createElement(DigestCard, { agent: 'helperbot', digest: null, learned: [], review: review as never, now: NOW, lapsing: 'THE ROWS' }))

  test('in plain words, in neither count, closed', () => {
    const h = draw(rows(3))
    expect(h).toContain('3 notes</strong> the nightly read set aside: they may rest on mail or other people&#x27;s words. Nothing to do: they go by themselves within 14 days')
    expect(h).toContain('aria-expanded="false"')
    expect(h).not.toContain('THE ROWS')
    expect(h).not.toContain('digest-decisions')
    expect(h).toContain('>0</div>')
    expect(draw(rows(1))).toContain('1 note</strong> the nightly read set aside: it may rest on mail or other people&#x27;s words. Nothing to do: it goes by itself within 14 days')
  })
  test('beside one that is the owner\'s, only that one is counted; none = no fold', () => {
    const h = draw([...rows(2), ...rows(1, { id: 'c-00000099', outside: 'mail', lapses: undefined })])
    expect(h).toContain("1 thing I didn&#x27;t save on my own:")
    expect(draw([])).not.toContain('digest-lapsing')
  })
  test('the owner can still read and keep one; a note from its own day says so', () => {
    const one = (o: object, extra: object = {}) => renderToStaticMarkup(createElement(ReviewRowView, { row: rows(1, o)[0] as never, now: NOW, onReadAll: () => {}, ...extra }))
    expect(one({})).toContain('data-testid="review-keep"')
    expect(one({})).toContain('data-testid="review-read-all"')
    const own = one({ outside: 'dream-own', trigger: 'dream-own', source: 'web:main#r-1 2026-12-14', lapses: undefined, sorts: true })
    expect(own).toContain("From the agent&#x27;s own day · held")
    expect(own).toContain("From: dreaming, from the agent&#x27;s own day (your web chat, 12-14)")
    expect(own).not.toContain('Outside text.')
  })
  test('the label alone, without the server\'s word that the agent may keep it, never takes the warning away', () => {
    const h = renderToStaticMarkup(createElement(ReviewRowView, { row: rows(1, { outside: 'dream-own', trigger: 'job', source: 'job:j-00000001', lapses: undefined })[0] as never, now: NOW }))
    expect(h).toContain('⚠')
    expect(h).toContain('Outside text.')
    expect(h).not.toContain('own day')
  })
})
