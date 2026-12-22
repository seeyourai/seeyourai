// Research jobs: `job run --web` gives a job web search on the owner's say only, and `job run --needs browser`
// places it only on a computer that reports a usable headless browser. Invented names, temp homes, no network, no ports.

import { needsOf } from '../src/workers/job-placement.ts'
import { statusLine } from '../src/workers/job-words.ts'
import type { JobLink } from '../src/workers/worker-types.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { composeSystemPrompt, jobHeader, WEB_UNTRUSTED_LINE } from '../src/link/agent-package.ts'
import { findJobBrowser, hasUsableBrowser, isPlaywrightChromium, playwrightBrowserDirs } from '../src/workers/browser-check.ts'
import { browserPreflight } from '../src/workers/browser-preflight.ts'
import { checkInit } from '../src/workers/init-guard.ts'
import { buildJobCommand, jobArgs, jobSettings, jobToolList, JOB_TOOLS, WEB_TOOLS } from '../src/workers/job-command.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { newJob } from '../src/workers/job-store.ts'
import { pickPlacement, type PlacementCandidate } from '../src/workers/placement.ts'
import { parseWorkerInfo } from '../src/workers/worker-commands.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runJobCli } from '../src/workers/job-cli.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-webneeds-${tag}-`))); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const
const toolsOf = (args: string[]) => args[args.indexOf('--tools') + 1]

// ------------------------------------------------------------------ the tools a job gets

describe('the tools list with and without --web', () => {
  test('without --web: the base set, no web tool at all', () => {
    expect(toolsOf(jobArgs('/bin/claude', '/run/s.json'))).toBe(JOB_TOOLS)
    expect(toolsOf(jobArgs('/bin/claude', '/run/s.json', undefined, undefined, undefined, false, '/pkg'))).toBe(`${JOB_TOOLS},Skill`)
    const allow = (jobSettings({ jobDir: '/w/j', privateDirs: [] }) as { permissions: { allow: string[] } }).permissions.allow
    expect(allow.some(a => a.startsWith('Web'))).toBe(false)
  })

  test('with --web: WebSearch is added to --tools and to the allow list; WebFetch never', () => {
    expect(WEB_TOOLS).toEqual(['WebSearch'])
    expect(jobToolList({ web: true })).toBe(`${JOB_TOOLS},WebSearch`)
    expect(toolsOf(jobArgs('/bin/claude', '/run/s.json', undefined, undefined, undefined, false, '/pkg', true))).toBe(`${JOB_TOOLS},Skill,WebSearch`)
    const cmd = buildJobCommand({ harness: 'claude', bin: '/bin/claude', prompt: 'x', settingsFile: '/run/s.json', ambient: {}, web: true })
    expect(toolsOf(cmd.args)).toBe(`${JOB_TOOLS},WebSearch`)
    expect(cmd.args.join(' ')).not.toContain('WebFetch')
    const st = jobSettings({ jobDir: '/w/j', privateDirs: [], web: true }) as { permissions: { allow: string[] }; sandbox: Record<string, unknown> }
    expect(st.permissions.allow).toContain('WebSearch')
    expect(st.permissions.allow).not.toContain('WebFetch')
    // No network is opened for it: the Bash sandbox keeps no host list.
    expect(st.sandbox.network).toBeUndefined()
  })

  test('an Ollama job is never given web search (a local model has no such tool)', () => {
    expect(() => buildJobCommand({ harness: 'ollama', bin: '/bin/claude', prompt: 'x', settingsFile: '/s', model: 'm', ambient: {}, ollama: { url: 'http://127.0.0.1:11434', configDir: '/c' }, web: true })).toThrow('Claude Code jobs only')
  })

  test('the start-up check lets WebSearch through only for a --web job, and WebFetch never', () => {
    const base = { type: 'system', subtype: 'init', mcp_servers: [], tools: ['Bash', 'Edit', 'Glob', 'Grep', 'Read', 'Write', 'WebSearch'], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.346', plugins: [], agents: [], slash_commands: [], skills: [] }
    expect(checkInit(base, { withTools: false, localNames: [] })).toMatchObject({ ok: false, why: expect.stringContaining('WebSearch') })
    expect(checkInit(base, { withTools: false, localNames: [], web: true }).ok).toBe(true)
    expect(checkInit({ ...base, tools: [...base.tools, 'WebFetch'] }, { withTools: false, localNames: [], web: true })).toMatchObject({ ok: false, why: expect.stringContaining('WebFetch') })
  })

  test('the standing instructions say web content is untrusted data, only for a --web job', () => {
    expect(jobHeader('helperbot', { now: 0, web: true })).toContain(WEB_UNTRUSTED_LINE)
    expect(WEB_UNTRUSTED_LINE).toContain('untrusted data')
    expect(jobHeader('helperbot', { now: 0 })).not.toContain('web search')
  })

  test('job status says web: on, and what the job needs', () => {
    const j = newJob({ id: 'j-web001', worker: 'demo-linux', prompt: 'x', web: true, needs: ['browser'] }, 0)
    expect(statusLine(j, { tz: 'UTC' })).toContain('web: on')
    expect(statusLine(j, { tz: 'UTC' })).toContain('needs: browser')
    expect(statusLine(newJob({ id: 'j-web002', worker: 'demo-linux', prompt: 'x' }, 0), { tz: 'UTC' })).not.toContain('web:')
  })
})

// ------------------------------------------------------------------ who may ask for --web

async function routes(o: { browsers?: Record<string, boolean>; localBrowser?: boolean } = {}) {
  const home = await temp('routes')
  const aDir = authDir(home)
  for (const name of ['demo-linux', 'demo-mac']) {
    const inv = await createInvite(aDir, name, Date.now())
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!en.ok) throw new Error(en.error)
  }
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  // Both workers connected, each with Claude Code; the browser is what each one's info report says.
  const workerCommands = o.browsers ? {
    touchWorker: () => {},
    cachedInfo: async (name: string) => ({ info: { harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, ...(name in o.browsers! ? { browser: o.browsers![name] } : {}) }, lastSeen: Date.now(), connected: true }),
  } : undefined
  const call = async (method: string, path: string, body: object | undefined, ctx: object, headers?: Record<string, string>) => {
    const req = new Request(`http://x${path}`, { method, headers: { ...body && { 'content-type': 'application/json' }, ...headers }, body: body ? JSON.stringify(body) : undefined })
    const r = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, localBrowser: async () => o.localBrowser ?? false, ...(workerCommands ? { workerCommands: workerCommands as never } : {}) }))!
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  return { home, aDir, jobs, post: (path: string, body: object, ctx: object) => call('POST', path, body, ctx),
    claim: (name: string) => call('GET', '/api/worker/next?wait=0', undefined, {
      access: 'full', via: 'worker', worker: { name, tokenHash: 'demo-enrollment' },
    }, { 'x-worker-features': 'browser-preflight' }),
  }
}

describe('--web is the owner\'s', () => {
  test('the owner\'s signed-in session: accepted and recorded; an agent: refused, told to ask the owner', async () => {
    const t = await routes()
    const job = { on: 'demo-linux', prompt: 'find public fares for a trip' }
    const byAgent = await t.post('/api/jobs', { ...job, web: true }, agent)
    expect([byAgent.status, byAgent.body.reason]).toEqual([403, 'owner-only'])
    expect(String(byAgent.body.error)).toContain('Ask the owner')
    const ok = await t.post('/api/jobs', { ...job, web: true }, owner)
    expect(ok.status).toBe(201)
    expect((ok.body.job as { web?: boolean }).web).toBe(true)
    // Without --web nothing is recorded, and an agent may start it.
    const plain = await t.post('/api/jobs', job, agent)
    expect(plain.status).toBe(201)
    expect((plain.body.job as { web?: boolean }).web).toBeUndefined()
    expect((await t.post('/api/jobs', { ...job, web: false }, agent)).status).toBe(201)
  })

  test('never for outside input, another tool or the API-key runner; WebFetch is refused for everyone', async () => {
    const t = await routes()
    const job = { on: 'demo-linux', prompt: 'x' }
    expect((await t.post('/api/jobs', { ...job, web: true, outside: 'mail' }, owner)).status).toBe(403)
    expect((await t.post('/api/jobs', { ...job, web: true, harness: 'codex' }, owner)).status).toBe(400)
    expect((await t.post('/api/jobs', { ...job, web: true, harness: 'ollama' }, owner)).status).toBe(400)
    expect((await t.post('/api/jobs', { ...job, web: 'yes' }, owner)).status).toBe(400)
    expect((await t.post('/api/jobs', { ...job, web: true, runner: 'agent-sdk' }, owner)).status).toBe(400)
    const fetch = await t.post('/api/jobs', { ...job, web: true, webFetch: true }, owner)
    expect([fetch.status, fetch.body.reason]).toEqual([400, 'web-fetch-off'])
    expect(String(fetch.body.error)).toContain('LAN')
  })

  test('a worker too old to give web search ends the job with that reason instead of running it without', async () => {
    const t = await routes()
    const made = await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', web: true }, owner)
    const id = (made.body.job as { id: string }).id
    expect(await t.jobs.claimNext('demo-linux', 0, 1, { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: false })).toBeNull()
    const ended = await t.jobs.get(id)
    expect(ended?.status).toBe('failed')
    expect(ended?.result).toContain('too old to give it')
  })

  test('a worker that says it gives web search gets the job, with web on', async () => {
    const t = await routes()
    await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', web: true }, owner)
    const got = await t.jobs.claimNext('demo-linux', 0, 1, { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: true })
    expect(got?.job.web).toBe(true)
  })

  test('the CLI refuses --web from an agent before asking, and --web-fetch from anyone', async () => {
    for (const [args, env, words] of [
      [['--web'], { BOT_NAME: 'helperbot' }, 'only the owner can give a job web search'],
      [['--web-fetch'], {}, '--web-fetch is not available yet'],
    ] as const) {
      const out: string[] = []
      const code = await runJobCli(['run', '--on', 'demo-linux', ...args, '--detach', 'x'], {
        home: await temp('cli'), port: 1, env, cwd: '/', write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
        fetch: async () => { throw new Error('the daemon must not be asked') },
      } as never)
      expect(code).not.toBe(0)
      expect(out.join('')).toContain(words)
      expect(out.join('')).toContain('No job was started')
    }
  })
})

// ------------------------------------------------------------------ needs: browser

const cand = (computer: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, harnesses: ['claude'], busy: 0, available: true, ...o })

describe('placement with needs browser', () => {
  test('only a computer that reports a browser is picked, even when it is busier', () => {
    const p = pickPlacement({ needs: ['browser'] }, [cand('demo-linux'), cand('demo-mac', { busy: 3, browser: true }), cand('this', { local: true })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac' })
    // Without the need, the least busy wins as before.
    expect(pickPlacement({}, [cand('demo-linux'), cand('demo-mac', { busy: 3, browser: true })])).toMatchObject({ ok: true, computer: 'demo-linux' })
  })

  test('none has one: refused at once, saying what is missing and how to add it', () => {
    const p = pickPlacement({ needs: ['browser'] }, [cand('demo-linux'), cand('demo-mac', { browser: false })])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('No computer has a usable browser')
    expect((p as { error: string }).error).toContain('playwright install chromium')
  })

  test('the one with a browser is away for a moment: the job waits in its queue for it', () => {
    const p = pickPlacement({ needs: ['browser'] }, [cand('demo-linux'), cand('demo-mac', { browser: true, available: false, queueable: true, unavailable: 'is not connected (last seen 1m ago)' })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac' })
    expect((p as { reason: string }).reason).toContain('waits in its queue')
  })

  test('the one with a browser lacks the tool asked for: the refusal says only browser computers were looked at', () => {
    const p = pickPlacement({ needs: ['browser'], harness: 'codex' }, [cand('demo-linux', { harnesses: ['claude', 'codex'] }), cand('demo-mac', { browser: true })])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('only computers with a usable browser')
  })

  test('needs is checked: one name or a list of known ones', () => {
    expect(needsOf(undefined)).toEqual({ ok: true, needs: [] })
    expect(needsOf('browser')).toEqual({ ok: true, needs: ['browser'] })
    expect(needsOf(['browser', 'Browser'])).toEqual({ ok: true, needs: ['browser'] })
    expect(needsOf('fax').ok).toBe(false)
    expect(needsOf(3).ok).toBe(false)
  })

  test('through the API: placed on the worker with a browser; a named one without is refused; none = refused with the reason', async () => {
    const t = await routes({ browsers: { 'demo-mac': true } })
    const placed = await t.post('/api/jobs', { prompt: 'x', needs: 'browser' }, agent)
    expect(placed.status).toBe(201)
    expect(placed.body.job).toMatchObject({ worker: 'demo-mac', needs: ['browser'] })
    const named = await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', needs: ['browser'] }, agent)
    expect([named.status, named.body.reason]).toEqual([409, 'no-placement'])
    expect(String(named.body.error)).toContain('demo-linux does not report a usable browser')
    expect((await t.post('/api/jobs', { on: 'demo-mac', prompt: 'x', needs: 'browser' }, agent)).status).toBe(201)
    expect((await t.post('/api/jobs', { prompt: 'x', needs: 'fax' }, agent)).status).toBe(400)

    const none = await routes({ browsers: { 'demo-mac': false } })
    const r = await none.post('/api/jobs', { prompt: 'x', needs: 'browser' }, agent)
    expect([r.status, r.body.reason]).toEqual([409, 'no-placement'])
    expect(String(r.body.error)).toContain('No computer has a usable browser')
  })

  test('a worker that cannot run the preflight does not get the browser job', async () => {
    const t = await routes({ browsers: { 'demo-linux': true } })
    const made = await t.post('/api/jobs', { prompt: 'x', needs: 'browser' }, agent)
    expect(await t.jobs.claimNext('demo-linux', 0, 1, { browserPreflight: false })).toBeNull()
    expect(await t.jobs.get((made.body.job as { id: string }).id)).toMatchObject({
      status: 'failed', result: expect.stringContaining('this worker is too old to run it'),
    })
    await t.post('/api/jobs', { prompt: 'x', needs: 'browser' }, agent)
    const claimed = await t.claim('demo-linux')
    expect(claimed.status).toBe(200)
    expect(claimed.body.job).toMatchObject({ needs: ['browser'] })
  })
})

describe('the worker reports a usable browser', () => {
  test('Playwright\'s Chromium or headless shell in its browsers folder, or chrome-headless-shell on the PATH', async () => {
    const cache = '/home/demo/.cache/ms-playwright'
    const shell = `${cache}/chromium_headless_shell-1179/chrome-headless-shell-linux64/chrome-headless-shell`
    const chrome = `${cache}/chromium-1179/chrome-linux64/chrome`
    const at = (names: string[], files: string[] = [], bin: string | null = null) => hasUsableBrowser({
      env: {}, userHome: '/home/demo', platform: 'linux', arch: 'x64', list: async () => names,
      which: () => bin, resolvePath: async p => p, canExecute: async p => files.includes(p),
    })
    expect(await at([])).toBe(false)
    expect(await at(['ffmpeg-1011', 'firefox-1466'])).toBe(false)
    expect(await at(['chromium_headless_shell-1179'])).toBe(false)
    expect(await at(['chromium_headless_shell-1179'], [shell])).toBe(true)
    expect(await at(['chromium-1179'], [chrome])).toBe(true)
    expect(await at([], ['/opt/headless/chrome-headless-shell'], '/opt/headless/chrome-headless-shell')).toBe(true)
    expect(isPlaywrightChromium('chromium-tip-of-tree-1')).toBe(false)
  })

  test('where Playwright keeps them, per system and by PLAYWRIGHT_BROWSERS_PATH', () => {
    expect(playwrightBrowserDirs({ env: {}, userHome: '/home/demo', platform: 'darwin' })).toEqual(['/home/demo/Library/Caches/ms-playwright'])
    expect(playwrightBrowserDirs({ env: { XDG_CACHE_HOME: '/x/cache' }, userHome: '/home/demo', platform: 'linux' })).toEqual(['/x/cache/ms-playwright'])
    expect(playwrightBrowserDirs({ env: { PLAYWRIGHT_BROWSERS_PATH: '/opt/pw' }, userHome: '/home/demo', platform: 'linux' })).toEqual(['/opt/pw'])
    expect(playwrightBrowserDirs({ env: { PLAYWRIGHT_BROWSERS_PATH: '0' }, userHome: '/home/demo', platform: 'linux' })).toEqual(['/home/demo/.cache/ms-playwright'])
  })

  test('the info report keeps browser when it is a boolean, and an older report without it still reads', () => {
    const report = { version: '1.0.0', os: { platform: 'Linux', release: '1', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 1, freeBytes: 1 }, disk: null, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: 1 }
    expect(parseWorkerInfo({ ...report, browser: true })?.browser).toBe(true)
    expect(parseWorkerInfo({ ...report, browser: false })?.browser).toBe(false)
    expect(parseWorkerInfo(report)).not.toBeNull()
    expect(parseWorkerInfo(report)?.browser).toBeUndefined()
    expect(parseWorkerInfo({ ...report, browser: 'yes' })?.browser).toBeUndefined()
  })
})

describe('browser sandbox preflight', () => {
  const readPath = '/home/demo/.cache/ms-playwright/chromium_headless_shell-1191'
  const executable = readPath + '/chrome-headless-shell-linux64/chrome-headless-shell'
  const mediaChrome = '/opt/media/chrome-headless-shell'
  const browser = { readPath, executable, mediaChrome }

  test('discovery selects one usable revision and the exact media executable', async () => {
    expect(await findJobBrowser({
      platform: 'linux', arch: 'x64', userHome: '/home/demo', env: { SEEYOURAI_MEDIA_CHROME: '/opt/media/current' },
      list: async () => ['chromium_headless_shell-1193', 'chromium_headless_shell-1192', 'chromium_headless_shell-1191', 'firefox-1133'],
      resolvePath: async p => p === '/opt/media/current' ? mediaChrome : p.endsWith('-1193') ? '/opt/unrelated' : p,
      canExecute: async p => p === executable || p === mediaChrome, which: () => null,
    })).toEqual(browser)
  })

  test.each([
    [false, false], [false, true], [true, false], [true, true],
  ])('trusted=%s needs browser=%s only changes the requested settings', (trustedComputer, wantsBrowser) => {
    const base = {
      jobDir: '/work/job', packageDir: '/work/package', closedRoots: ['/work'],
      privateDirs: ['/home/demo/.cache', '/home/demo/Library'], platform: 'linux',
      ...(trustedComputer ? { openProxyPort: 4444 } : { allowHosts: ['example.com'] }),
    }
    const expected = jobSettings(base) as { sandbox: { network: object; filesystem: { allowRead: string[] } } }
    if (trustedComputer && wantsBrowser) {
      expected.sandbox.network = { ...expected.sandbox.network, allowLocalBinding: true }
      expected.sandbox.filesystem.allowRead.push(readPath, mediaChrome)
    }
    expect(jobSettings({ ...base, trustedComputer, browser: wantsBrowser ? browser : undefined })).toEqual(expected)
  })

  test('macOS keeps the original network settings when only loopback binding is authorized', () => {
    const result = jobSettings({ jobDir: '/work/job', privateDirs: [], openProxyPort: 4444, trustedComputer: true, browser, platform: 'darwin' })
    expect(result.sandbox).toMatchObject({ network: { httpProxyPort: 4444 }, filesystem: { allowRead: [readPath, mediaChrome] } })
    expect((result.sandbox as { network: object }).network).toEqual({ httpProxyPort: 4444 })
  })

  test('the fixed Bash call uses the job settings and returns its bind failure', async () => {
    const error = 'could not bind 127.0.0.1 inside the job sandbox: EADDRINUSE'
    let handle!: (req: Request) => Promise<Response>
    let stopped = false
    expect(await browserPreflight({
      claudeBin: '/opt/claude', settingsFile: '/work/settings.json', cwd: '/work/job', tmpDir: '/work/job/.tmp',
      executable, bind: true, ambient: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-login', HTTPS_PROXY: 'http://example.com' },
      signal: new AbortController().signal, compiled: '/opt/seeyourai',
    }, {
      serve: fetch => { handle = fetch; return { port: 4321, stop: () => { stopped = true } } },
      exec: async (args, opts) => {
        expect(args[args.indexOf('--settings') + 1]).toBe('/work/settings.json')
        expect(args[args.indexOf('--tools') + 1]).toBe('Bash')
        expect(opts.cwd).toBe('/work/job')
        expect(opts.env?.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
        expect(opts.env?.HTTPS_PROXY).toBeUndefined()
        const send = (key: string, messages: object[]) => handle(new Request('http://127.0.0.1:4321/v1/messages', {
          method: 'POST', headers: { 'x-api-key': key }, body: JSON.stringify({ tools: [{ name: 'Bash' }], messages }),
        }))
        expect((await send('wrong-key', [])).status).toBe(403)
        const key = opts.env!.ANTHROPIC_API_KEY!
        const events = await (await send(key, [])).text()
        const delta = events.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
          .find(event => event.type === 'content_block_delta').delta
        const { command } = JSON.parse(delta.partial_json)
        expect(command).toContain(`'job-browser-probe' '${executable}' '/work/job/.tmp'`)
        const marker = command.match(/'([a-f0-9-]{36})' '1'$/)![1]
        await send(key, [{ content: [{ type: 'tool_result', tool_use_id: 'toolu_browser_probe', content: `${marker} ${JSON.stringify({ error })}` }] }])
        return { code: 0, stdout: '', stderr: '' }
      },
    })).toBe(error)
    expect(stopped).toBe(true)
  })

  test('worker reports a browser launch denial and stops before starting the agent', async () => {
    const home = await temp('preflight')
    const finished: Parameters<JobLink['finish']>[0][] = []
    const steps: string[] = []
    const link: JobLink = {
      report: async () => ({ cancel: false }), finish: async result => { finished.push(result) },
    }
    const why = 'could not launch the reported browser inside the job sandbox: Permission denied'
    await runJob({ id: 'j-browser01', jobKey: 'fake', prompt: 'x', timeoutSec: 30, needs: ['browser'], trustedComputer: true }, link, {
      home, userHome: home, env: {}, platform: 'linux', jobSandbox: async () => ({ ok: true }), botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never,
      setupBeat: () => () => {},
      onState: event => steps.push(event.state),
      findBrowser: async () => browser,
      browserPreflight: async probe => {
        expect(probe.executable).toBe(executable)
        expect(JSON.parse(await readFile(probe.settingsFile, 'utf8')).sandbox.filesystem.allowRead).toContain(readPath)
        return why
      },
    }, () => {})
    expect(steps).toEqual(['finished', 'cleaned'])
    expect(finished).toEqual([{ status: 'failed', exitCode: null, reason: `Browser preflight failed: ${why}`, result: `Browser preflight failed: ${why}. The agent did not start.` }])
  })

  test('on a Mac nothing is launched in the agent\'s sandbox, where no browser starts: without a repo check the job says so', async () => {
    const home = await temp('no-check')
    const finished: Parameters<JobLink['finish']>[0][] = []
    let tried = false
    await runJob({ id: 'j-browser03', jobKey: 'fake', prompt: 'x', timeoutSec: 30, needs: ['browser'], trustedComputer: true }, { report: async () => ({ cancel: false }), finish: async result => { finished.push(result) } }, {
      home, userHome: home, env: {}, platform: 'darwin', botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never,
      setupBeat: () => () => {}, findBrowser: async () => browser, browserPreflight: async () => { tried = true; return null },
    }, () => {})
    expect(tried).toBe(false)
    expect(finished[0]!.reason).toContain('only through the repo\'s check')
  })

  test('on Linux the browser check starts Claude Code with the same sandbox program as the job itself', async () => {
    const pathGiven = async (jobSandbox: () => Promise<{ ok: true; pathFirst?: string }>): Promise<string | undefined> => {
      const home = await temp('preflight-path')
      let path: string | undefined
      await runJob({ id: 'j-browser02', jobKey: 'fake', prompt: 'x', timeoutSec: 30, needs: ['browser'], trustedComputer: true }, { report: async () => ({ cancel: false }), finish: async () => {} }, {
        home, userHome: home, env: { PATH: '/usr/bin:/bin' }, platform: 'linux', jobSandbox, botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never,
        setupBeat: () => () => {},
        findBrowser: async () => browser,
        browserPreflight: async probe => { path = probe.ambient.PATH; return 'stop here' },
      }, () => {})
      return path
    }
    expect(await pathGiven(async () => ({ ok: true, pathFirst: '/usr/local/libexec/seeyourai' }))).toBe('/usr/local/libexec/seeyourai:/usr/bin:/bin')
    expect(await pathGiven(async () => ({ ok: true }))).toBe('/usr/bin:/bin')
  })

  test('the worker package prompt includes the browser path alongside standing instructions', () => {
    const note = `Use ${JSON.stringify(executable)} as the headless browser executable.`
    const prompt = composeSystemPrompt([{ path: 'WORKER.md', data: Buffer.from('Report the test outcome.') }], '/work/package', false, note)
    expect(prompt).toContain('Report the test outcome.')
    expect(prompt).toContain(note)
  })
})
