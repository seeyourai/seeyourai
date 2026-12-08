// Links on a card: which addresses are allowed, what they are called, how they are stored in the
// Backlog.md file (references + link_labels), the CLI verbs, the route, and the box on the page.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { boardRoutes, type BoardOpts } from '../src/commands/board-routes.ts'
import { runBoard } from '../src/commands/board-cli.ts'
import { changeBoard, loadBoard, newTaskFile, parseTask, patchTaskFile } from '../src/lib/bot/board.ts'
import { linkWords, linksFrom, normalizeLinkUrl } from '../src/lib/bot/board-links.ts'
import type { ReactElement } from 'react'
import type { BoardAction, BoardTask } from '../src/lib/bot/board-model.ts'
import { applyAction } from '../src/ui/task-page.ts'
import { mkdtemp } from './tmp'

// The page's component pulls in the DOM; load it the way task-page.test.ts does, so tsc for the engine does not follow it.
type ViewProps = { bot: string; board: { statuses: string[]; tasks: BoardTask[] }; task: BoardTask; act: (a: BoardAction) => Promise<boolean>; leave: (a: BoardAction) => Promise<void> }
const { TaskView } = (await import('../src/ui/components/TaskPage.tsx' as string)) as { TaskView: (p: ViewProps) => ReactElement }

const NOW = new Date(2026, 11, 5, 10, 30)
const PR = 'https://github.com/example-org/example-repo/pull/92'

describe('which addresses are links', () => {
  test('http and https only, no spaces, no credentials, capped', () => {
    expect(normalizeLinkUrl(PR)).toBe(PR)
    expect(normalizeLinkUrl(' http://example.com ')).toBe('http://example.com/')
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'ftp://example.com/x', 'example.com', 'https://', 'https://u:p@example.com/', 'https://example.com/a b', '', `https://example.com/${'a'.repeat(2000)}`]) {
      expect(normalizeLinkUrl(bad)).toBeNull()
    }
  })
})

describe('what a link is called', () => {
  test('GitHub pull request, issue and commit by their number; else label; else host and path', () => {
    expect(linkWords({ url: PR })).toEqual({ title: 'Pull request #92', sub: 'example-org/example-repo', kind: 'pull' })
    expect(linkWords({ url: 'https://github.com/example-org/example-repo/issues/12' }).title).toBe('Issue #12')
    expect(linkWords({ url: 'https://github.com/example-org/example-repo/commit/0123456789abcdef' }).title).toBe('Commit 0123456')
    expect(linkWords({ url: 'https://example.com/docs/battery-sizes', label: 'Battery sizes' })).toEqual({ title: 'Battery sizes', sub: 'example.com', kind: 'web' })
    expect(linkWords({ url: 'https://www.example.com/docs/battery-sizes' }).title).toBe('example.com/docs/battery-sizes')
    expect(linkWords({ url: 'https://github.com/example-org/example-repo' }).kind).toBe('web')
  })
})

describe('the file', () => {
  const card = (extra = '') => `---\nid: TASK-1\ntitle: A card\nstatus: To Do\nassignee: []\ncreated_date: '2026-12-01 10:00'\nlabels: []\ndependencies: []\n${extra}ordinal: 1000\n---\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nHello\n<!-- SECTION:DESCRIPTION:END -->\n`
  test('a card without links is byte-identical after an edit that is not about links, and has none', () => {
    const raw = card()
    expect(parseTask(raw)!.links).toBeUndefined()
    expect(patchTaskFile(raw, { ordinal: 1000 }, NOW).replace(/updated_date.*\n/, '')).toBe(raw)
  })
  test('links go in references as plain URLs, labels beside them; other references stay', () => {
    const raw = card("references:\n  - TASK-9\n  - docs/plan.md\n")
    const next = patchTaskFile(raw, { links: [{ url: PR }, { url: 'https://example.com/a', label: 'A page' }] }, NOW)
    expect(next).toContain("references:\n  - TASK-9\n  - docs/plan.md\n  - 'https://github.com/example-org/example-repo/pull/92'\n  - 'https://example.com/a'\n")
    expect(next).toContain("link_labels:\n  - 'https://example.com/a A page'\n")
    const t = parseTask(next)!
    expect(t.links).toEqual([{ url: PR }, { url: 'https://example.com/a', label: 'A page' }])
    const back = parseTask(patchTaskFile(next, { links: [] }, NOW))!
    expect(back.links).toBeUndefined()
    expect(patchTaskFile(next, { links: [] }, NOW)).toContain('references:\n  - TASK-9\n  - docs/plan.md\n')
    expect(patchTaskFile(next, { links: [] }, NOW)).not.toContain('link_labels')
  })
  test('a new card with links, and links read from a hand-written card; non-http references are not links', () => {
    const raw = newTaskFile({ id: 'TASK-2', title: 'T', status: 'To Do', assignee: [], labels: [], description: '', links: [{ url: PR }] }, NOW)
    expect(raw).toContain('references:')
    expect(parseTask(raw)!.links).toEqual([{ url: PR }])
    expect(linksFrom(['TASK-3', 'javascript:alert(1)', PR, PR], [])).toEqual([{ url: PR }])
  })
})

async function folder(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'syai-board-links-'))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('the link action', () => {
  test('add, relabel, remove, with a note line each; rejects bad addresses and more than 20', async () => {
    await folder(async dir => {
      await changeBoard(dir, { action: 'add', title: 'Fix the tap', links: [PR] }, NOW)
      let t = (await loadBoard(dir)).tasks[0]!
      expect(t.links).toEqual([{ url: PR }])
      await changeBoard(dir, { action: 'link', id: t.id, url: 'https://example.com/a', label: 'A page' }, NOW)
      t = (await loadBoard(dir)).tasks[0]!
      expect(t.links).toHaveLength(2)
      expect(t.comments.at(-1)!.body).toBe('Linked: A page https://example.com/a')
      const same = await changeBoard(dir, { action: 'link', id: t.id, url: 'https://example.com/a', label: 'A page' }, NOW)
      expect(same.summary).toBe('')
      await expect(changeBoard(dir, { action: 'link', id: t.id, url: 'javascript:alert(1)' }, NOW)).rejects.toThrow(/http/)
      await expect(changeBoard(dir, { action: 'add', title: 'x', links: ['file:///etc/hosts'] }, NOW)).rejects.toThrow(/http/)
      await changeBoard(dir, { action: 'link', id: t.id, url: PR, remove: true }, NOW)
      t = (await loadBoard(dir)).tasks[0]!
      expect(t.links).toEqual([{ url: 'https://example.com/a', label: 'A page' }])
      expect(t.comments.at(-1)!.body).toBe(`Unlinked: ${PR}`)
      await expect(changeBoard(dir, { action: 'link', id: t.id, url: PR, remove: true }, NOW)).rejects.toThrow(/no such link/)
      for (let i = 0; i < 19; i++) await changeBoard(dir, { action: 'link', id: t.id, url: `https://example.com/p${i}` }, NOW)
      await expect(changeBoard(dir, { action: 'link', id: t.id, url: 'https://example.com/more' }, NOW)).rejects.toThrow(/20 links/)
    })
  })
  test('done with links attaches them in the same change', async () => {
    await folder(async dir => {
      await changeBoard(dir, { action: 'add', title: 'Ship it' }, NOW)
      const id = (await loadBoard(dir)).tasks[0]!.id
      await changeBoard(dir, { action: 'done', id, links: [PR] }, NOW)
      const t = (await loadBoard(dir)).tasks[0]!
      expect(t.status).toBe('Done')
      expect(t.links).toEqual([{ url: PR }])
    })
  })
})

describe('seeyourai board link', () => {
  test('link, label, remove, add --link, done --link, bad scheme', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-board-links-cli-'))
    try {
      const dir = join(home, 'folders', 'alphabot')
      await mkdir(join(home, 'bots'), { recursive: true })
      await mkdir(dir, { recursive: true })
      await writeFile(join(home, 'bots', 'alphabot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
      let n = 0
      const run = (...args: string[]) => runBoard([...args, '--bot', 'alphabot'], { home, env: {}, cwd: home, now: () => new Date(NOW.getTime() + 60_000 * n++) })
      const a = await run('add', 'Open a PR', '--link', PR, '--link', 'https://example.com/x')
      expect(a.code).toBe(0)
      const id = (await loadBoard(dir)).tasks[0]!.id
      expect((await loadBoard(dir)).tasks[0]!.links).toHaveLength(2)
      const l = await run('link', id, 'https://example.com/y', '--label', 'Design doc')
      expect(l.text).toContain('Linked')
      expect((await run('show', id)).text).toContain('https://example.com/y  (Design doc)')
      expect((await run('link', id, 'file:///etc/passwd')).code).toBe(1)
      expect((await run('link', id, 'javascript:alert(1)')).text).toContain('http')
      expect((await run('link', id, 'https://example.com/y', '--remove')).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]!.links).toHaveLength(2)
      expect((await run('done', id, '--link', 'https://example.com/z')).code).toBe(0)
      const t = (await loadBoard(dir)).tasks[0]!
      expect(t.status).toBe('Done')
      expect(t.links!.map(x => x.url)).toContain('https://example.com/z')
      expect((await readdir(join(dir, 'backlog', 'tasks'))).length).toBe(1)
      expect((await readFile(join(dir, 'backlog', 'tasks', (await readdir(join(dir, 'backlog', 'tasks')))[0]!), 'utf8'))).toContain('references:')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('the route', () => {
  test('POST link needs full access and returns the links on the board', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-board-links-route-'))
    try {
      const dir = join(home, 'folders', 'helperbot')
      await mkdir(join(home, 'bots'), { recursive: true })
      await mkdir(dir, { recursive: true })
      await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
      const told: string[] = []
      const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, tell: async (_b, t) => { told.push(t) } }
      const call = async (body: unknown, access = 'full') => {
        const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
        return (await boardRoutes(req, new URL(req.url), { access: access as never }, o))!
      }
      await call({ action: 'add', title: 'Card' })
      expect((await call({ action: 'link', id: 'HELP-1', url: PR }, 'host')).status).toBeGreaterThanOrEqual(400)
      const r = await call({ action: 'link', id: 'HELP-1', url: PR })
      expect(r.status).toBe(200)
      expect(((await r.json()) as { tasks: { links: unknown }[] }).tasks[0]!.links).toEqual([{ url: PR }])
      expect(told.at(-1)).toContain('linked')
      expect((await call({ action: 'link', id: 'HELP-1', url: 'javascript:1' })).status).toBe(400)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('the page', () => {
  const task: BoardTask = { id: 'HELP-1', title: 'A card', status: 'To Do', assignee: [], labels: [], dependencies: [], created: '', updated: '', description: 'Hi', notes: '', comments: [] }
  const view = (t: BoardTask) => renderToStaticMarkup(createElement(TaskView, { bot: 'helperbot', board: { statuses: ['To Do', 'Done'], tasks: [t] }, task: t, act: async () => true, leave: async () => {} }))
  test('links draw as new-tab anchors with their words; none is one quiet line', () => {
    const html = view({ ...task, links: [{ url: PR }, { url: 'https://example.com/a', label: 'A <page>' }] })
    expect(html).toContain('Pull request #92')
    expect(html).toContain('example-org/example-repo')
    expect(html).toContain('A &lt;page&gt;')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('href="https://example.com/a"')
    expect(view(task)).toContain('No links yet')
  })
  test('a link shown at once, and taken off again', () => {
    const added = applyAction(task, { action: 'link', id: 'HELP-1', url: PR, label: 'PR' })
    expect(added.links).toEqual([{ url: PR, label: 'PR' }])
    expect(applyAction(added, { action: 'link', id: 'HELP-1', url: PR, remove: true }).links).toBeUndefined()
    expect(applyAction(task, { action: 'link', id: 'HELP-1', url: 'javascript:1' })).toBe(task)
  })
})
