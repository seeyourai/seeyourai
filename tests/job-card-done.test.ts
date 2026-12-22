// THE CARD of a job whose change was merged (src/workers/job-card.ts endsCard and mayFinishCard, job-files.ts finishCard): marked done
// from the primary's own record of the landing, with the link and the summary; every other end proposes it, as before. Real git, the
// real job service and board in temp homes; no model, no network, no ports.

import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkCardPrs, type GhRunner } from '../src/board/pr-checks.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { endsCard, mayFinishCard } from '../src/workers/job-card.ts'
import { landingFile, saveLandings } from '../src/workers/job-landing.ts'
import { noticeText } from '../src/workers/job-notice.ts'
import type { Job } from '../src/workers/job-store.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { copiesWorld, git } from './helpers/copies.ts'

const REPO = 'https://github.com/demo/app'
const PR = `${REPO}/pull/7`
type J = { id: string; key: string; card: string }

async function world(script = `#!/bin/sh\necho ${PR}\n`, gh?: GhRunner) {
  const t = await copiesWorld(gh ? { prChecks: { gh, cache: new Map() } } : {})
  const into = join(t.home, 'checkout')
  await git(t.home, 'clone', '-q', t.src, into)
  await git(into, 'remote', 'set-url', 'origin', REPO)
  await mkdir(join(t.botDir, 'config'), { recursive: true })
  await writeFile(landingFile(t.botDir), script)
  await chmod(landingFile(t.botDir), 0o755)
  await saveLandings(t.home, [{ agent: 'helperbot', repo: REPO, into }])
  const board = (act: Parameters<typeof changeBoard>[1]) => changeBoard(t.botDir, act, new Date(t.clock.t))
  /** A job on a card in In Progress, whose change was reviewed and landed. */
  const landed = async (): Promise<J> => {
    const j = await t.start({ repo: REPO })
    await board({ action: 'move', id: j.card, status: 'In Progress' })
    await t.commit(`change ${j.id}`)
    await t.review(j, 'VERDICT: SHIP')
    await t.pack(j)
    expect(await t.tool(j, { tool: 'land', title: 'a', text: 'b' })).toMatchObject({ ok: true })
    for (let i = 0; i < 300; i++) { const r = await t.tool(j, { tool: 'land_wait', waitS: 0 }) as { ended?: boolean }; if (r.ended) return j; await Bun.sleep(10) }
    throw new Error('it never ended')
  }
  const card = async (id: string) => (await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.id === id)!
  /** The commits it has now, sent back as its worker does at the end. */
  const bundle = async (j: J) => {
    const file = join(t.home, `${j.id}.end`)
    await git(t.src, 'update-ref', `refs/heads/job/${j.id}`, 'HEAD')
    await git(t.src, 'bundle', 'create', file, `refs/heads/job/${j.id}`, '--not', t.base)
    expect(await t.jobs.putBundle(j.id, LOCAL_WORKER, j.key, { file }, 1)).toMatchObject({ ok: true })
  }
  const said = async (j: J) => (await card(j.card)).comments.map(c => c.body).join('\n')
  return { ...t, landed, card, board, bundle, said }
}

describe('a job whose change was merged', () => {
  test('ends: its card is done, once, with the link and its summary, and nobody else\'s card moves', async () => {
    const t = await world()
    await t.board({ action: 'add', title: 'Another', status: 'In Progress' })
    const other = (await loadBoard(t.botDir, 'helperbot')).tasks.at(-1)!.id
    const j = await t.landed()
    await t.bundle(j)
    expect((await t.card(j.card)).status).toBe('In Progress')
    expect(await t.tool(j, { tool: 'done', summary: 'It says hello.\nAll tests pass.' })).toMatchObject({ ok: true })
    // Still its worker's to end.
    expect((await t.card(j.card)).status).toBe('In Progress')
    await t.finish(j, '')
    const c = await t.card(j.card)
    expect(c.status).toBe('Done')
    expect(c.links).toContainEqual(expect.objectContaining({ url: PR }))
    expect(await t.said(j)).toContain('Why: It says hello.')
    expect(await t.said(j)).toContain(`its change is merged (${PR}), so this card is marked done.`)
    expect(await t.said(j)).not.toContain('proposes this card is done')
    expect((await t.card(other)).status).toBe('In Progress')
    expect(noticeText({ job: await t.job(j.id), kind: 'done', events: [] })).toContain('Its card is marked done.')
    // Moved back by the owner later: it stays.
    await t.board({ action: 'move', id: j.card, status: 'In Progress' })
    await t.notes(j.card)
    expect((await t.card(j.card)).status).toBe('In Progress')
  })

  const stays = async (t: Awaited<ReturnType<typeof world>>, j: J, status = 'In Progress') => {
    expect((await t.card(j.card)).status).toBe(status)
    expect(await t.said(j)).not.toContain('marked done')
  }

  test('it ended blocked, failed, or with commits after the merged one: the card stays', async () => {
    const t = await world()
    const blocked = await t.landed()
    await t.tool(blocked, { tool: 'done', summary: 'half of it', blocked: true })
    await t.finish(blocked, '')
    await stays(t, blocked)
    const failed = await t.landed()
    await t.finish(failed, 'ran out of time', { status: 'failed', exitCode: 1 })
    await stays(t, failed)
    const more = await t.landed()
    await t.commit('not merged')
    await t.bundle(more)
    await t.finish(more, 'all done')
    await stays(t, more)
    expect(await t.said(more)).toContain('proposes this card is done')
  })

  test('the owner moved it, or put it on hold: it stays where it is', async () => {
    const t = await world()
    const moved = await t.landed()
    await t.board({ action: 'move', id: moved.card, status: 'To Do' })
    await t.finish(moved, 'all done')
    await stays(t, moved, 'To Do')
    const held = await t.landed()
    await t.board({ action: 'edit', id: held.card, labels: ['blocked'] })
    await t.finish(held, 'all done')
    await stays(t, held)
  })

  test('its computer is no longer trusted at the end: it only proposes', async () => {
    const t = await world()
    const j = await t.landed()
    await saveTrustedComputers(t.home, [])
    await t.finish(j, 'all done')
    await stays(t, j)
    expect(await t.said(j)).toContain('proposes this card is done')
  })

  test('a second pull request it linked just before the end is checked first, though its note still waits', async () => {
    const asked: string[] = []
    const t = await world(undefined, async a => { asked.push(a[2]!); return { ok: true, out: '{"state":"CLOSED"}' } })
    const j = await t.landed()
    await t.tool(j, { tool: 'note', text: 'one' })
    await t.tool(j, { tool: 'note', text: 'two' })
    await t.tool(j, { tool: 'link', url: `${REPO}/pull/8`, label: 'more' })
    expect((await t.card(j.card)).links?.map(l => l.url)).not.toContain(`${REPO}/pull/8`)
    await t.finish(j, 'all done')
    expect(asked).toEqual([`${REPO}/pull/8`])
    await stays(t, j)
    expect((await t.card(j.card)).links).toContainEqual({ url: `${REPO}/pull/8`, label: 'more' })
    expect(await t.said(j)).toContain('proposes this card is done')
  })

  test('while GitHub is asked about another pull request on the card, other jobs go on, and the card is looked at again after', async () => {
    let asking = () => {}
    let answer = () => {}
    const asked = new Promise<void>(r => { asking = r })
    const gate = new Promise<void>(r => { answer = r })
    const t = await world(undefined, async () => { asking(); await gate; return { ok: true, out: '{"state":"MERGED"}' } })
    const j = await t.landed()
    await t.board({ action: 'link', id: j.card, url: `${REPO}/pull/8` })
    const end = t.finish(j, 'all done')
    await asked
    expect(await Promise.race([t.jobs.exclusive(async () => 'free'), Bun.sleep(3000).then(() => 'held')])).toBe('free')
    await t.board({ action: 'move', id: j.card, status: 'To Do' })
    answer()
    await end
    await stays(t, j, 'To Do')
  })

  test('an end with a wrong key is refused, and GitHub is not asked for it', async () => {
    const asked: string[] = []
    const gh: GhRunner = async args => { asked.push(args.join(' ')); return { ok: true, out: '{"state":"MERGED"}' } }
    const t = await world(undefined, gh)
    const j = await t.landed()
    await t.board({ action: 'link', id: j.card, url: `${REPO}/pull/9` })
    expect(await t.jobs.finish(j.id, LOCAL_WORKER, 'wrong-key', { status: 'done', result: 'x', exitCode: 0 })).toMatchObject({ ok: false, status: 403 })
    expect(asked).toEqual([])
  })

  test('it ended before its landing did: GitHub is asked without holding other jobs there too', async () => {
    let asking = () => {}
    let answer = () => {}
    const asked = new Promise<void>(r => { asking = r })
    const gate = new Promise<void>(r => { answer = r })
    const t = await world(`#!/bin/sh\ntouch started\nwhile [ ! -e go ]; do sleep 0.05; done\necho ${PR}\n`, async () => { asking(); await gate; return { ok: true, out: '{"state":"MERGED"}' } })
    const j = await t.start({ repo: REPO })
    await t.board({ action: 'move', id: j.card, status: 'In Progress' })
    await t.commit('mine')
    await t.review(j, 'VERDICT: SHIP')
    await t.pack(j)
    await t.tool(j, { tool: 'land', title: 'a', text: 'b' })
    const into = join(t.home, 'checkout')
    const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 500; i++) { if (await f()) return; await Bun.sleep(10) } throw new Error('it never came') }
    await until(() => Bun.file(join(into, 'started')).exists())
    await t.board({ action: 'link', id: j.card, url: `${REPO}/pull/8` })
    await t.finish(j, 'all done')
    await writeFile(join(into, 'go'), '')
    await asked
    expect(await Promise.race([t.jobs.exclusive(async () => 'free'), Bun.sleep(3000).then(() => 'held')])).toBe('free')
    answer()
    await until(async () => (await t.card(j.card)).status === 'Done')
  })

  test('that it was not merged, or only the job says so: it stays', async () => {
    const t = await world('#!/bin/sh\nexit 3\n')
    const j = await t.landed()
    await t.tool(j, { tool: 'link', url: PR, label: 'merged' })
    await t.finish(j, `Merged: ${PR}`)
    await stays(t, j)
  })
})

test('the rules, one by one', () => {
  const job = { status: 'done', outcome: 'done', agent: 'helperbot', card: { bot: 'helperbot', id: 'HELP-1' }, land: { state: 'landed', commit: 'c1' } } as unknown as Job
  expect(endsCard(job, 'c1')).toBe(true)
  expect(endsCard(job, undefined)).toBe(true)
  for (const [more, tip] of [[{}, 'c2'], [{}, null], [{ card: { bot: 'otherbot', id: 'O-1' } }, 'c1'], [{ card: undefined }, 'c1'], [{ commitsLost: 'x' }, undefined], [{ unansweredQuestion: true }, 'c1'], [{ land: { state: 'unknown', commit: 'c1' } }, 'c1'], [{ land: undefined }, 'c1']] as const) expect(endsCard({ ...job, ...more } as Job, tip)).toBe(false)
  const lanes = ['To Do', 'In Progress', 'Done']
  const t = { status: 'In Progress', assignee: ['@helperbot'], labels: [] as string[] }
  expect(mayFinishCard(t, lanes)).toBe(true)
  for (const more of [{ status: 'Done' }, { assignee: ['@human'] }, { labels: ['needs-you'] }, { labels: ['stopped-by-you'] }, { labels: ['On hold'] }]) expect(mayFinishCard({ ...t, ...more }, lanes)).toBe(false)
  expect(mayFinishCard(t, ['Open', 'Closed'])).toBe(false)
})

test('a pull request this computer saw merged is not asked about; another one on the card is', async () => {
  const asked: string[] = []
  const gh = async (a: string[]) => { asked.push(a[2]!); return { ok: true, out: '{"state":"CLOSED"}' } }
  const o = { gh, cache: new Map(), merged: [PR] }
  expect(await checkCardPrs([{ url: PR }], o)).toEqual({ state: 'ok' })
  expect(await checkCardPrs([{ url: PR }, { url: `${REPO}/pull/8` }], o)).toMatchObject({ state: 'refuse' })
  expect(asked).toEqual([`${REPO}/pull/8`])
})
