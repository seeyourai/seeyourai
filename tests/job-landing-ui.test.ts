// "Jobs may merge their own reviewed work" on Computers: what the section shows in each state, and the page's calls through the
// one route as the owner, a member, a signed-out visitor and an owner whose sign-in is old. Invented names, temp homes.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { memberAllows } from '../src/access/member-policy.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { loadLandings, saveLandings } from '../src/workers/job-landing.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const owner = () => ({ access: 'full', via: 'session', signIn: true, scope: 'owner', proofAt: Date.now() }) as const
const staleOwner = { access: 'full', via: 'session', signIn: true, scope: 'owner', proofAt: Date.now() - 3_600_000 } as const
const member = { access: 'full', via: 'session', signIn: true, scope: 'member', person: { personId: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', agents: ['helperbot'] }, proofAt: Date.now() } as const
const signedOut = { access: 'full', via: 'perimeter', signIn: true } as const
const REPO = 'https://example.com/demo/app'

const temps: string[] = []
const realFetch = globalThis.fetch
const had = 'location' in globalThis
beforeAll(() => { if (!had) Object.assign(globalThis, { location: { pathname: '/', search: '', origin: 'http://x' } }) })
afterAll(async () => {
  globalThis.fetch = realFetch
  if (!had) delete (globalThis as Record<string, unknown>).location
  for (const d of temps) await rm(d, { recursive: true, force: true })
})

/** The page's api calls answered by the real route, as this session. helperbot is an agent here, with no landing file yet. */
async function wire(ctx: object) {
  const home = await mkdtemp(join(tmpdir(), 'syai-landui-'))
  temps.push(home)
  const botsDir = join(home, 'bots'), botDir = join(home, 'helper-folder')
  await mkdir(botsDir, { recursive: true })
  await mkdir(join(botDir, 'config'), { recursive: true })
  await writeFile(join(botsDir, 'helperbot.env'), `BOT_NAME=helperbot\nBOT_DIR=${botDir}\n`)
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => botDir, localEnabled: async () => true })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(new URL(String(input instanceof Request ? input.url : input), 'http://x').href, init)
    return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, botsDir, jobs, identify: async () => null, fromJob: async () => false }))!
  }) as typeof fetch
  const { api } = await ui('api.ts')
  return { home, botDir, api }
}
const allow = { action: 'allow', agent: 'helperbot', repo: REPO, into: '/srv/demo/app' } as const
const fails = (p: Promise<unknown>) => p.then(() => null, (e: Error & { status?: number; reason?: string }) => e)

describe('the route as the page calls it', () => {
  test('the owner turns it on, reads why it is not ready, and turns it off', async () => {
    const { home, botDir, api } = await wire(owner())
    expect((await api.jobLandings()).landings).toEqual([])
    expect((await api.setJobLanding(allow)).missing).toContain('config/land')
    expect(await loadLandings(home)).toEqual([{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app' }])
    expect((await api.jobLandings()).landings[0].missing).toContain('is not there')
    await writeFile(join(botDir, 'config', 'land'), '#!/bin/sh\n')
    await chmod(join(botDir, 'config', 'land'), 0o755)
    expect((await api.jobLandings()).landings).toEqual([{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app' }])
    await api.setJobLanding({ action: 'remove', agent: 'helperbot', repo: REPO })
    expect(await loadLandings(home)).toEqual([])
  })

  test('the same checks as the command come back with their words', async () => {
    const { home, api } = await wire(owner())
    expect((await fails(api.setJobLanding({ ...allow, into: 'demo/app' })))?.message).toContain('the full path of your checkout')
    expect((await fails(api.setJobLanding({ ...allow, repo: 'file:///demo' })))?.message).toContain('a repo URL like')
    expect((await fails(api.setJobLanding({ ...allow, agent: 'nobot' })))?.message).toBe("no agent called 'nobot' on this computer")
    expect(await loadLandings(home)).toEqual([])
  })

  test('an owner whose sign-in is old is asked to confirm, for on and off', async () => {
    const { home, api } = await wire(staleOwner)
    expect((await fails(api.setJobLanding(allow)))?.reason).toBe('confirm-it-is-you')
    expect(await loadLandings(home)).toEqual([])
    await saveLandings(home, [{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app' }])
    expect((await fails(api.setJobLanding({ action: 'remove', agent: 'helperbot', repo: REPO })))?.reason).toBe('confirm-it-is-you')
    expect(await loadLandings(home)).toHaveLength(1)
  })

  for (const [who, ctx] of [['a member', member], ['a signed-out visitor', signedOut]] as const) {
    test(`${who} neither reads nor changes it`, async () => {
      const { home, api } = await wire(ctx)
      await saveLandings(home, [{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app' }])
      expect((await fails(api.jobLandings()))?.status).toBe(403)
      expect((await fails(api.setJobLanding(allow)))?.status).toBe(403)
      expect((await fails(api.setJobLanding({ action: 'remove', agent: 'helperbot', repo: REPO })))?.status).toBe(403)
      expect(await loadLandings(home)).toHaveLength(1)
    })
  }

  test('the member gate never lets the route run', () => {
    const person = { personId: member.person.personId, agents: ['helperbot'] }
    for (const method of ['GET', 'POST']) expect(memberAllows(person, method, new URL('http://x/api/jobs/landing'))).toBe(false)
  })
})

describe('the section', () => {
  const draw = async (rows: object[] | null, error: string | null = null) => {
    const { LandingPanel } = await ui('components/LandingSection.tsx')
    return renderToStaticMarkup(createElement(LandingPanel, { rows, agents: ['helperbot'], busy: false, error, onAllow: async () => true, onOff: () => {} }))
  }

  test('anyone but the owner sees nothing', async () => {
    const { LandingSection } = await ui('components/LandingSection.tsx')
    expect(renderToStaticMarkup(createElement(LandingSection, { isOwner: false }))).toBe('')
    expect(renderToStaticMarkup(createElement(LandingSection, { isOwner: true }))).toContain('Jobs may merge their own reviewed work')
  })

  test('not read yet, off everywhere, and on', async () => {
    const loading = await draw(null)
    expect(loading).toContain('say ship first, and your agent&#x27;s own landing file does the merge.')
    expect(loading).not.toContain('off for every agent')
    const off = await draw([])
    expect(off).toContain('This is off for every agent and repo.')
    for (const id of ['job-landing-agent', 'job-landing-repo', 'job-landing-into', 'job-landing-allow']) expect(off).toContain(`data-testid="${id}"`)
    const on = await draw([{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app' }])
    expect(on).toContain(REPO)
    expect(on).toContain('Through /srv/demo/app')
    expect(on).toContain('Turn off')
    expect(on).not.toContain('Not ready yet')
  })

  test('an agent with no landing file is named with the file and the docs section; a refusal is shown', async () => {
    const html = await draw([{ agent: 'helperbot', repo: REPO, into: '/srv/demo/app', missing: "the landing file (config/land in the agent's folder) is not there" }], 'no agent called x')
    expect(html).toContain('Not ready yet')
    expect(html).toContain('config/land')
    expect(html).toContain('Jobs that land their own work')
    expect(html).toContain('docs/WORKERS.md')
    expect(html).toContain('no agent called x')
  })
})
