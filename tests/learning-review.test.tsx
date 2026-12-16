// The learning review: the route's shape (queued, held, accepted mix; growth log merge; who sees held text) and the page's
// rows, labels, empty state and which api each button calls. Static markup, not a browser.

import { afterAll, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { brainChangeRoutes } from '../src/commands/brain-changes-routes.ts'
import { saveChange, type ChangeRecord } from '../src/lib/jobs/brain-changes.ts'
import { growthFile, type GrowthEntry } from '../src/lib/jobs/teach.ts'
import { firstLine, learnedRows, reviewRows } from '../src/lib/jobs/learning-review.ts'
import { fromLabel, kindLabel, LearnedList, noteParts, ReviewRowView, sourceWords } from '../src/ui/components/LearningReview.tsx'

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
    expect(calls).toEqual(['accept', 'decline'])
    const heldCalls: string[] = []
    const heldTree = (ReviewRowView as any)({ row: row({ state: 'quarantined' }), onAccept: () => heldCalls.push('accept'), onKeep: () => heldCalls.push('keep'), onDrop: () => heldCalls.push('drop') })
    buttons.length = 0; walk(heldTree); buttons.forEach(b => b.props.onClick())
    expect(heldCalls).toEqual(['keep', 'drop'])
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

  test('the history groups by day, undo only where allowed, empty says so', () => {
    const rows = [
      { id: 'c-00000001', kind: 'instructions', text: 'Be kind.', from: 'owner:/learn', why: '', how: 'accepted', at: Date.UTC(2026, 11, 15, 10, 5) },
      { id: 'c-00000002', kind: 'note', text: 'Use tabs.', from: 'dream-owner', why: '', how: 'accepted', at: Date.UTC(2026, 11, 14, 9, 0) },
    ] as never
    const out = renderToStaticMarkup(createElement(LearnedList, { rows, }))
    expect(out.match(/learned-day/g)?.length).toBe(2)
    expect(out).toContain('2026-12-15')
    expect(out).toContain('from you, with /learn · accepted 10:05')
    expect(out).not.toContain('learned-flag')
    expect(renderToStaticMarkup(createElement(LearnedList, { rows: [] }))).toContain('Nothing learned yet.')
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

describe('automatic learning on the page', () => {
  test('the page: auto badge and Flag on an accepted line, struck-through text and "flagged" on a flagged one', () => {
    const base = { kind: 'note', from: 'dream-owner', why: '', how: 'accepted', at: Date.UTC(2026, 11, 15, 10, 5) }
    const out = renderToStaticMarkup(createElement(LearnedList, { rows: [
      { ...base, id: 'c-00000001', text: 'Shop opens at 7.', auto: true, flaggable: true },
      { ...base, id: 'c-00000002', text: 'Old fact.', auto: true, flagged: true, flaggable: false },
    ] as never }))
    expect(out.match(/learned-flag"/g)?.length).toBe(1)
    expect(out.match(/data-testid="learned-auto"/g)?.length).toBe(1)
    expect(out.match(/data-testid="learned-flagged"/g)?.length).toBe(1)
    expect(out).toMatch(/line-through[^>]*data-testid="learned-text">Old fact\./)
    expect(out).not.toContain('learned-undo')
  })
})
