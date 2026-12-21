// The brain folder card's API (commands/brain-folder-routes.ts, lib/core/brain-folder.ts) and its render.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { execCapture } from '../src/lib/system/proc.ts'
import { brainFolderRoutes } from '../src/commands/brain-folder-routes.ts'
import { stripCredentials } from '../src/lib/core/brain-folder.ts'
import { classifyRoute, scopeAllows } from '../src/lib/access/scope-policy.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtempSync } from './tmp'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BrainFolderCard } = (await ui('components/BrainFolderPanel.tsx')) as { BrainFolderCard: (p: Record<string, unknown>) => ReactElement }

let root: string
let user: string
/** The code looks for `.git` in every parent, so "not a git repo" cannot be set up when the temp folder is inside a checkout (a job sandbox). */
const tmpInCheckout = (() => {
  for (let d = realpathSync(tmpdir()); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return true
    if (dirname(d) === d) return false
  }
})()
const config = () => { try { return readFileSync(join(root, 'config'), 'utf8') } catch { return '' } }
const FULL: RouteCtx = { access: 'full' }
const LOGIN: RouteCtx = { access: 'login' }
const call = async (method: 'GET' | 'POST', ctx: RouteCtx, body?: unknown, env: Record<string, string | undefined> = {}) => {
  const req = new Request('http://x/api/brain-folder', { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
  const res = (await brainFolderRoutes(req, new URL(req.url), ctx, { seeyouraiHome: root, env, userHome: user }))!
  return { status: res.status, json: (await res.json()) as Record<string, any> }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-brain-')))
  user = join(root, 'user')
  mkdirSync(user, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('GET', () => {
  test('default: not set, folder missing', async () => {
    const { json } = await call('GET', FULL)
    expect(json).toMatchObject({ source: 'default', exists: false, isGitRepo: false, remote: null, contents: { bots: 0, boards: 0, skills: 0 }, homes: [], canChange: true })
    expect(json.path).toBe(join(root, 'brain'))
  })
  test('from config, with a ~ path', async () => {
    mkdirSync(join(user, 'demo-brain', 'bots', 'helperbot'), { recursive: true })
    writeFileSync(join(root, 'config'), `BRAIN_ROOT=${join(user, 'demo-brain')}\n`)
    const { json } = await call('GET', LOGIN)
    expect(json).toMatchObject({ source: 'config', exists: true, canChange: false })
    expect(json.path).toBe('~/demo-brain')
    expect(json.contents.bots).toBe(1)
  })
  test('the environment wins and is named', async () => {
    writeFileSync(join(root, 'config'), `BRAIN_ROOT=${join(user, 'a')}\n`)
    const { json } = await call('GET', FULL, undefined, { SEEYOURAI_BRAIN_ROOT: join(user, 'b') })
    expect(json.source).toBe('env')
    expect(json.path).toBe('~/b')
  })
  test('a git repo: remote without credentials, counts of bots, boards, skills', async () => {
    const b = join(user, 'demo-brain')
    mkdirSync(join(b, '.git'), { recursive: true })
    writeFileSync(join(b, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://alex:ghp_example@github.com/example/demo-brain\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n')
    for (const d of ['bots/helperbot', 'bots/gardenbot', 'boards/default', 'skills/tidy', 'skills/no-skill-file']) mkdirSync(join(b, d), { recursive: true })
    writeFileSync(join(b, 'skills', 'tidy', 'SKILL.md'), '# tidy\n')
    writeFileSync(join(root, 'config'), `BRAIN_ROOT=${b}\n`)
    const { json } = await call('GET', FULL)
    expect(json).toMatchObject({ exists: true, isGitRepo: true, remote: 'https://github.com/example/demo-brain', contents: { bots: 2, boards: 1, skills: 1 } })
    expect(JSON.stringify(json)).not.toContain('ghp_')
  })
  test('stripCredentials', () => {
    expect(stripCredentials('https://tok@github.com/e/r.git')).toBe('https://github.com/e/r.git')
    expect(stripCredentials('git@github.com:example/demo-brain.git')).toBe('git@github.com:example/demo-brain.git')
  })

  const declare = (name: string, dir: string) => {
    mkdirSync(join(root, 'bots'), { recursive: true })
    writeFileSync(join(root, 'bots', `${name}.env`), `BOT_DIR=${dir}\nEXAMPLE_TOKEN=example-token\n`)
  }
  const gitAt = (dir: string) => mkdirSync(join(dir, '.git'), { recursive: true })

  test('agents inside one git repo group at the repo root, not the parent of BOT_DIR', async () => {
    const brain = join(user, 'Development', 'example-brain')
    gitAt(brain)
    declare('notesbot', '~/Development/example-brain/agents/notesbot')
    declare('helperbot', join(brain, 'agents', 'helperbot'))
    const { json } = await call('GET', FULL)
    expect(json.homes).toEqual([{ path: '~/Development/example-brain', count: 2, isGitRepo: true, agents: ['helperbot', 'notesbot'] }])
    expect(JSON.stringify(json)).not.toContain('example-token')
  })

  test.skipIf(tmpInCheckout)('a plain folder groups at the parent, and is not a git repo', async () => {
    declare('helperbot', join(user, 'notes', 'helperbot'))
    declare('notesbot', join(user, 'notes', 'notesbot'))
    const { json } = await call('GET', FULL)
    expect(json.homes).toEqual([{ path: '~/notes', count: 2, isGitRepo: false, agents: ['helperbot', 'notesbot'] }])
  })

  test.skipIf(tmpInCheckout)('a mix stays apart: the git repo at its top, the plain folder at its parent', async () => {
    const brain = join(user, 'Development', 'example-brain')
    gitAt(brain)
    declare('helperbot', join(brain, 'agents', 'helperbot'))
    declare('notesbot', join(brain, 'agents', 'notesbot'))
    declare('filebot', join(user, 'plain', 'filebot'))
    const { json } = await call('GET', FULL)
    expect(json.homes).toEqual([
      { path: '~/Development/example-brain', count: 2, isGitRepo: true, agents: ['helperbot', 'notesbot'] },
      { path: '~/plain', count: 1, isGitRepo: false, agents: ['filebot'] },
    ])
  })
})

describe('POST', () => {
  test('writes BRAIN_ROOT, keeps other lines and comments, moves and creates nothing', async () => {
    writeFileSync(join(root, 'config'), '# mine\nTELEGRAM_ADMIN_CHAT_ID=1\nBRAIN_ROOT=/old\n')
    const target = join(user, 'new-brain')
    const { status, json } = await call('POST', FULL, { path: target })
    expect(status).toBe(200)
    expect(config()).toBe(`# mine\nTELEGRAM_ADMIN_CHAT_ID=1\nBRAIN_ROOT=${target}\n`)
    expect(json).toMatchObject({ source: 'config', exists: false })
    expect(existsSync(target)).toBe(false)
  })
  test('~ is expanded; create: true makes the folder', async () => {
    const { json } = await call('POST', FULL, { path: '~/made', create: true })
    expect(existsSync(join(user, 'made'))).toBe(true)
    expect(json).toMatchObject({ path: '~/made', exists: true })
  })
  test('refuses a relative path', async () => {
    const { status } = await call('POST', FULL, { path: 'brain' })
    expect(status).toBe(400)
    expect(config()).toBe('')
  })
  test('refuses while the environment overrides, and says so', async () => {
    const { status, json } = await call('POST', FULL, { path: join(user, 'x') }, { SEEYOURAI_BRAIN_ROOT: join(user, 'b') })
    expect(status).toBe(409)
    expect(json.error).toContain('SEEYOURAI_BRAIN_ROOT')
    expect(config()).toBe('')
  })
  test('403 without full access; 400 without a path', async () => {
    expect((await call('POST', LOGIN, { path: join(user, 'x') })).status).toBe(403)
    expect((await call('POST', FULL, {})).status).toBe(400)
    expect(config()).toBe('')
  })
  test('scope is unchanged: chat may not read or change it, no-terminal may, and a login device is still refused', async () => {
    expect(classifyRoute('GET', '/api/brain-folder')).toBe('no-terminal')
    expect(classifyRoute('POST', '/api/brain-folder')).toBe('no-terminal')
    expect(scopeAllows('chat', 'GET', '/api/brain-folder')).toBe(false)
    expect(scopeAllows('chat', 'POST', '/api/brain-folder')).toBe(false)
    expect(scopeAllows('no-terminal', 'GET', '/api/brain-folder')).toBe(true)
    expect(scopeAllows('no-terminal', 'POST', '/api/brain-folder')).toBe(true)
    expect((await call('POST', LOGIN, { path: '~/Development/example-brain' })).status).toBe(403)
    expect(config()).toBe('')
  })
  test('the folder agents share is saved by the same POST, and still moves nothing', async () => {
    const brain = join(user, 'Development', 'example-brain')
    mkdirSync(join(brain, '.git'), { recursive: true })
    mkdirSync(join(root, 'bots'), { recursive: true })
    writeFileSync(join(root, 'bots', 'helperbot.env'), `BOT_DIR=${join(brain, 'agents', 'helperbot')}\n`)
    const { json } = await call('GET', FULL)
    expect(json.homes[0].path).toBe('~/Development/example-brain')
    const saved = await call('POST', FULL, { path: json.homes[0].path })
    expect(saved.status).toBe(200)
    expect(saved.json).toMatchObject({ source: 'config', path: '~/Development/example-brain', isGitRepo: true })
    expect(config()).toBe(`BRAIN_ROOT=${brain}\n`)
  })
  test('repo: clones an existing brain git repo and writes BRAIN_ROOT', async () => {
    const src = join(root, 'src-brain')
    const bare = join(root, 'remote.git')
    mkdirSync(join(src, 'bots', 'helperbot'), { recursive: true })
    writeFileSync(join(src, 'bots', 'helperbot', 'AGENTS.md'), '# helperbot\n')
    await execCapture(['git', 'init', '-b', 'main', src])
    await execCapture(['git', '-C', src, 'config', 'user.email', 'test@example.invalid'])
    await execCapture(['git', '-C', src, 'config', 'user.name', 'Test'])
    await execCapture(['git', '-C', src, 'add', '.'])
    await execCapture(['git', '-C', src, 'commit', '-m', 'init'])
    await execCapture(['git', 'clone', '--bare', src, bare])

    const target = join(user, 'cloned-brain')
    const { status, json } = await call('POST', FULL, { path: '~/cloned-brain', repo: bare })
    expect(status).toBe(200)
    expect(json).toMatchObject({ path: '~/cloned-brain', source: 'config', exists: true, isGitRepo: true, remote: bare, contents: { bots: 1, boards: 0, skills: 0 } })
    expect(existsSync(join(target, 'bots', 'helperbot', 'AGENTS.md'))).toBe(true)
    expect(config()).toContain(`BRAIN_ROOT=${target}\n`)
  })
  test('repo: refuses non-empty folder, bad repo address, or when env overrides', async () => {
    const nonEmpty = join(user, 'full')
    mkdirSync(nonEmpty, { recursive: true })
    writeFileSync(join(nonEmpty, 'file'), 'x')
    expect((await call('POST', FULL, { path: nonEmpty, repo: 'https://github.com/example/brain.git' })).status).toBe(400)
    expect((await call('POST', FULL, { path: join(user, 'b'), repo: 'ext::sh -c true' })).status).toBe(400)
    expect((await call('POST', FULL, { path: join(user, 'b'), repo: 'https://github.com/example/brain.git' }, { SEEYOURAI_BRAIN_ROOT: join(user, 'env-b') })).status).toBe(409)
    expect(config()).toBe('')
  })
})

describe('the card', () => {
  const base = { path: '~/demo-brain', source: 'config', exists: true, isGitRepo: true, remote: 'https://github.com/example/demo-brain', contents: { bots: 2, boards: 1, skills: 3 }, canChange: true }
  const card = (info: Record<string, unknown> | null, p: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(BrainFolderCard, { info, error: null, editing: false, busy: false, onEdit() {}, onSave() {}, ...p }))
  test('set up: path, source, Exists, remote, counts, Change; no warnings', () => {
    const h = card(base)
    for (const t of ['~/demo-brain', 'from config', 'Exists', 'https://github.com/example/demo-brain', '2 agents', '1 board', '3 skills', 'Change']) expect(h).toContain(t)
    expect(h).not.toContain('brain-warn')
  })
  test('not set and missing: both facts and the warning', () => {
    const h = card({ ...base, path: '~/.seeyourai/brain', source: 'default', exists: false, isGitRepo: false, remote: null, contents: { bots: 0, boards: 0, skills: 0 } })
    expect(h).toContain('default: not set')
    expect(h).toContain('Missing')
    expect(h).toContain('New agents would go into a folder that does not exist yet.')
  })
  test('exists but not a git repo: the warning is about this folder', () => {
    const h = card({ ...base, isGitRepo: false, remote: null })
    expect(h).toContain('New agents go here, and this folder is not a git repo, so they won&#x27;t be backed up or synced.')
    expect(h).not.toContain('nothing here is backed up')
  })
  const shared = { path: '~/Development/example-brain', count: 2, isGitRepo: true, agents: ['helperbot', 'notesbot'] }
  const unset = { ...base, path: '~/.seeyourai/brain', source: 'default', exists: true, isGitRepo: false, remote: null, contents: { bots: 0, boards: 0, skills: 0 }, homes: [shared] }
  test('where agents live, and the button only when the setting is unset and most share one git folder', () => {
    const h = card(unset)
    expect(h).toContain('Your agents live in')
    expect(h).toContain('~/Development/example-brain · 2 agents · git repo')
    expect(h).toContain('Use ~/Development/example-brain for new agents')
    expect(h.indexOf('brain-path')).toBeLessThan(h.indexOf('brain-warn-git'))
    expect(h.indexOf('brain-warn-git')).toBeLessThan(h.indexOf('brain-homes'))
    expect(h.indexOf('brain-homes')).toBeLessThan(h.indexOf('brain-use'))
    expect(card({ ...unset, source: 'config' })).not.toContain('brain-use')
    expect(card({ ...unset, source: 'env' })).not.toContain('brain-use')
    expect(card({ ...unset, canChange: false })).not.toContain('brain-use')
    expect(card({ ...unset, homes: [shared, { path: '~/plain', count: 2, isGitRepo: false, agents: ['filebot', 'otherbot'] }] })).not.toContain('brain-use')
    expect(card({ ...unset, homes: [{ path: '~/plain', count: 4, isGitRepo: false, agents: ['a', 'b', 'c', 'd'] }] })).not.toContain('brain-use')
    expect(card({ ...unset, homes: [] })).not.toContain('Your agents live in')
    expect(card({ ...base, homes: [shared] })).toContain('~/Development/example-brain · 2 agents · git repo')
    expect(card({ ...base, homes: [shared] })).not.toContain('brain-use')
  })
  test('from the environment: no Change button; read-only device: none either', () => {
    expect(card({ ...base, source: 'env' })).not.toContain('>Change<')
    expect(card({ ...base, source: 'env' })).toContain('from environment')
    expect(card({ ...base, canChange: false })).not.toContain('>Change<')
  })
  test('editing: the note that nothing moves', () => {
    expect(card(base, { editing: true })).toContain('Changing this does not move anything: new agents, boards and skills go to the new folder.')
  })
})
