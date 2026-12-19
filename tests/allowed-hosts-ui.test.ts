// The "Allowed hosts for jobs" section on Computers: the page's add/remove go through the one route, the server's
// reason for a refused name reaches the page, and only the owner's session can change the list.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { loadAllowedHosts } from '../src/lib/jobs/allow-hosts.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { offListText } from '../src/commands/job-cli.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

const temps: string[] = []
const realFetch = globalThis.fetch
const had = 'location' in globalThis
beforeAll(() => { if (!had) Object.assign(globalThis, { location: { pathname: '/', search: '', origin: 'http://x' } }) })
afterAll(async () => {
  globalThis.fetch = realFetch
  if (!had) delete (globalThis as Record<string, unknown>).location
  for (const d of temps) await rm(d, { recursive: true, force: true })
})

/** The page's api calls answered by the real route, as this session; every call is recorded. */
async function wire(ctx: object) {
  const home = await mkdtemp(join(tmpdir(), 'syai-hostsui-'))
  temps.push(home)
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
  const calls: { method: string; path: string; body: unknown }[] = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(new URL(String(input instanceof Request ? input.url : input), 'http://x').href, init)
    const url = new URL(req.url)
    calls.push({ method: req.method, path: url.pathname, body: req.method === 'POST' ? await req.clone().json() : null })
    return (await jobRoutes(req, url, ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false }))!
  }) as typeof fetch
  const { api } = await ui('api.ts')
  return { home, calls, api }
}

describe('allowed hosts on Computers', () => {
  test('add and remove call the route and the list on disk follows', async () => {
    const { home, calls, api } = await wire(owner)
    const { withHost, withoutHost } = await ui('allowed-hosts.ts')
    expect((await api.allowedJobHosts()).hosts).toEqual([]) // empty is the default
    let hosts = (await api.setAllowedJobHosts(withHost([], '  Registry.Example.org '))).hosts
    expect(hosts).toEqual(['registry.example.org'])
    hosts = (await api.setAllowedJobHosts(withHost(hosts, 'files.example.org'))).hosts
    expect(await loadAllowedHosts(home)).toEqual(['registry.example.org', 'files.example.org'])
    hosts = (await api.setAllowedJobHosts(withoutHost(hosts, 'registry.example.org'))).hosts
    expect(await loadAllowedHosts(home)).toEqual(['files.example.org'])
    expect(calls.filter(c => c.method === 'POST').every(c => c.path === '/api/jobs/allowed-hosts')).toBe(true)
    expect(calls.at(-1)!.body).toEqual({ hosts: ['files.example.org'] })
  })

  test('a name the server refuses comes back with its reason, and nothing is saved', async () => {
    const { home, api } = await wire(owner)
    for (const bad of ['printer.local', 'box.tail1234.ts.net', '127.0.0.1.nip.io']) {
      const err = await api.setAllowedJobHosts([bad]).then(() => null, (e: Error) => e)
      expect(err?.message).toContain('is refused')
    }
    expect(await api.setAllowedJobHosts(['printer.local']).catch((e: Error) => e.message)).toContain('reach this computer or its private network')
    expect(await loadAllowedHosts(home)).toEqual([])
  })

  test('a session that is not the owner cannot change the list, and can still read it', async () => {
    const { home, api } = await wire(agent)
    const err = await api.setAllowedJobHosts(['registry.example.org']).then(() => null, (e: Error) => e)
    expect(err).not.toBeNull()
    expect(await loadAllowedHosts(home)).toEqual([])
    expect((await api.allowedJobHosts()).hosts).toEqual([])
  })

  test('the section: the owner gets Add and Remove, anyone else reads the list', async () => {
    const { AllowedHostsSection } = await ui('components/AllowedHostsSection.tsx')
    const mine = renderToStaticMarkup(createElement(AllowedHostsSection, { isOwner: true }))
    expect(mine).toContain('Allowed hosts for jobs')
    expect(mine).toContain('A job can send anything it can read to these hosts. Add only hosts the jobs need, like a package registry.')
    expect(mine).toContain('data-testid="allowed-host-input"')
    expect(mine).not.toContain('Only the owner can change this.')
    const theirs = renderToStaticMarkup(createElement(AllowedHostsSection, { isOwner: false }))
    expect(theirs).toContain('Only the owner can change this.')
    expect(theirs).not.toContain('allowed-host-input')
  })

  test('the CLI refusal names the dashboard place as well as the route', () => {
    const text = offListText(['example.org'], [])
    expect(text).toContain('Computers')
    expect(text).toContain('Allowed hosts for jobs')
    expect(text).toContain('POST /api/jobs/allowed-hosts')
  })
})
