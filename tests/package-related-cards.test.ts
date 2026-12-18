// The cards a package carries besides its own: the cards of the agent's board that the task text names.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgentPackage, namedCards, PACKAGE_LIMITS, unpackPackage, unlockForRemoval, JOB_TOOL_NAMES } from '../src/lib/jobs/agent-package.ts'
import { relatedCardsOf } from '../src/lib/jobs/package-cards.ts'
import { readTarGz } from '../src/lib/jobs/package-tar.ts'
import type { BoardTask } from '../src/lib/bot/board-model.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) { await unlockForRemoval(d).catch(() => {}); await rm(d, { recursive: true, force: true }) } })
const NOW = 1_800_000_000_000

const task = (id: string, over: Partial<BoardTask> = {}): BoardTask => ({
  id, title: `Card ${id}`, status: 'In Progress', assignee: [], labels: [], dependencies: [], created: '', updated: '',
  description: `What ${id} is about.`, notes: '', comments: [], ...over,
})
const note = (n: number, body = `note ${n}`) => ({ author: 'helperbot', created: `2026-12-0${n % 9 + 1} 10:00`, body })
const board = { tasks: [task('HB-12', { comments: [note(1), note(2)] }), task('HB-13'), task('HB-14'), task('HB-15'), task('HB-16'), task('HB-17'), task('HB-18')], prefix: 'HB', prefixAliases: ['OLD'] }

describe('namedCards', () => {
  test('finds ids in any case, by the board prefix or an earlier one, once each, in order, and not the card itself', () => {
    expect(namedCards('continue hb-13, then old-12 and HB-13 again; skip HB-12', board, ['HB-12']).map(c => c.id)).toEqual(['HB-13'])
    expect(namedCards('continue hb-13, then old-12 and HB-13 again', board).map(c => c.id)).toEqual(['HB-13', 'HB-12'])
  })
  test('ignores other prefixes, unknown numbers and ids inside longer words', () => {
    expect(namedCards('XY-12, HB-99, preHB-13, HB-13x', board)).toEqual([])
  })
})

describe('what the package carries', () => {
  async function agentDir() {
    const root = await mkdtemp(join(tmpdir(), 'syai-related-'))
    temps.push(root)
    const dir = join(root, 'helperbot')
    await mkdir(join(dir, 'memory'), { recursive: true })
    await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\n')
    // Each card has its file on the board: a card with none is not sent.
    await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
    for (const t of board.tasks) await writeFile(join(dir, 'backlog', 'tasks', `${t.id.toLowerCase()} - Work.md`), `---\nid: ${t.id}\ntitle: ${t.title}\nstatus: ${t.status}\n---\n`)
    return dir
  }
  const files = (gz: Buffer) => Object.fromEntries(readTarGz(gz, { maxCompressed: 1 << 21, maxBytes: 1 << 22, maxFiles: 400 }).map(f => [f.path, f.data.toString('utf8')]))

  test('a card the task names goes in as cards/<ID>.md with its description and notes; the package unpacks', async () => {
    const dir = await agentDir()
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-rel', now: NOW, tools: JOB_TOOL_NAMES, related: namedCards('continue HB-12', board) })
    const f = files(b.gz)
    expect(f['cards/HB-12.md']).toContain('# HB-12: Card HB-12')
    expect(f['cards/HB-12.md']).toContain('Status: In Progress')
    expect(f['cards/HB-12.md']).toContain('What HB-12 is about.')
    expect(f['cards/HB-12.md']).toContain('note 2')
    expect(b.parts.find(p => p.path === 'cards/HB-12.md')?.part).toBe('card')
    const destDir = join(dir, '..', 'unpacked')
    await mkdir(destDir)
    const un = await unpackPackage(b.gz, { sha256: b.record.sha256, jobId: 'j-rel', destDir, now: NOW })
    expect(await readFile(join(un.dest, 'cards', 'HB-12.md'), 'utf8')).toContain('What HB-12 is about.')
    expect(await readFile(un.promptFile, 'utf8')).toContain('cards/<card id>.md')
  })

  test('at most 5 cards; each capped with a line saying what was cut; all capped together', async () => {
    const dir = await agentDir()
    const fat = (id: string) => task(id, { description: 'x'.repeat(20_000), comments: [note(1, 'old '.repeat(3000)), note(2, 'new note')] })
    const many = ['HB-12', 'HB-13', 'HB-14', 'HB-15', 'HB-16', 'HB-17'].map(fat)
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-rel', now: NOW, related: many, relatedMore: 0 })
    const f = files(b.gz)
    const cards = Object.keys(f).filter(p => p.startsWith('cards/'))
    expect(cards.length).toBeLessThanOrEqual(PACKAGE_LIMITS.relatedCards)
    const total = cards.reduce((n, p) => n + Buffer.byteLength(f[p]!), 0)
    expect(total).toBeLessThanOrEqual(PACKAGE_LIMITS.relatedTotalBytes)
    for (const p of cards) expect(Buffer.byteLength(f[p]!)).toBeLessThanOrEqual(PACKAGE_LIMITS.relatedCardBytes)
    expect(f['cards/HB-12.md']).toContain('cut to 8 KB')
    expect(b.warnings.join('\n')).toContain('HB-12: cut to 8 KB')
    expect(b.warnings.join('\n')).toContain('more cards than the 5')
  })

  test('a card that is also the job card is not repeated', async () => {
    const dir = await agentDir()
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, board.tasks[0], [], { jobId: 'j-rel', now: NOW, related: [board.tasks[0]!, board.tasks[1]!] })
    expect(Object.keys(files(b.gz)).filter(p => p.startsWith('cards/'))).toEqual(['cards/HB-13.md'])
  })
})

describe('relatedCardsOf reads only the board of the agent it is given', () => {
  const cardFile = (id: string, title: string, body: string) => ['---', `id: ${id}`, `title: ${title}`, 'status: In Progress', 'assignee: []', "created_date: '2026-12-01 10:00'", 'labels: []', '---', '', '## Description', '', '<!-- SECTION:DESCRIPTION:BEGIN -->', body, '<!-- SECTION:DESCRIPTION:END -->', ''].join('\n')
  async function boardOf(dir: string, prefix: string, id: string, body: string) {
    await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
    await writeFile(join(dir, 'backlog', 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ndate_format: yyyy-mm-dd hh:mm\ntask_prefix: "${prefix}"\n`)
    await writeFile(join(dir, 'backlog', 'tasks', `${id.toLowerCase()} - Work.md`), cardFile(id, 'Work', body))
  }
  test('its own card is found; a card of another agent\'s board is not, even when the task names it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'syai-related-board-'))
    temps.push(root)
    await boardOf(join(root, 'helperbot'), 'HB', 'HB-12', 'The helperbot plan.')
    await boardOf(join(root, 'otherbot'), 'OT', 'OT-5', 'Not for helperbot.')
    const r = await relatedCardsOf(join(root, 'helperbot'), 'helperbot', 'continue hb-12 and OT-5')
    expect(r.related.map(c => c.id)).toEqual(['HB-12'])
    expect(r.related[0]!.description).toContain('The helperbot plan.')
    expect((await relatedCardsOf(join(root, 'helperbot'), 'helperbot', 'continue hb-12', ['HB-12'])).related).toEqual([])
    expect((await relatedCardsOf(join(root, 'nowhere'), 'helperbot', 'HB-12')).related).toEqual([])
  })
})
