// A WORKER DOING REAL JOBS ON ONE MACHINE, end to end, with no model.
//
// A throwaway primary (the real daemon, on a free port) and a throwaway worker (its own home, joined with an invite
// through the worker port, then the same job loop `worker run` runs) share this computer. The "claude" is
// tests/fixtures/fake-job-harness.ts: it reads the job's prompt, settings and agent package, runs scripted steps and
// reports what it saw. Two jobs go out for an invented agent, and BOTH get the agent package (a repo job too):
//   package job  : --bot --card --memory  -> what of the agent reached the job, ask-back, the result on the card
//   repo job     : --repo (a local bare repo served over http) --card -> the package outside the checkout, then git log / checkout / commit inside the job's sandbox
//
// Git in the sandbox used to fail ("not a git repository": the job's .git pointed into <worker home>/worker/repos, which the sandbox
// denies); a job now has its own self-contained clone, and those cases are ordinary tests (macOS only: the sandbox stand-in).
// KNOWN FAILURES that remain (test.failing, so the fix flips them and bun says so):
//   - ask-back: reported to fail with ECONNRESET; it does NOT reproduce on one machine (it passes here), so it stays a plain test.
//   - what the agent package lacked (live skills, CLAUDE.md, a shared index, the MCP list, a package for a repo job) is fixed by the full agent package change: see the inventory table.
//
// macOS runs the git steps in a seatbelt profile built from the job's own settings file; elsewhere they are skipped.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/worker-e2e.test.ts

import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { chmod, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { type Tailnet, type TailnetNode } from '../src/access/host-credential.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { setBoardsRoot } from '../src/board/spaces.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { JOB_TMP_NAME } from '../src/workers/job-command.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { authSetPassword } from '../src/access/auth-cli.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { mkdtemp } from './tmp.ts'

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-worker', hostname: 'demo-worker', ips: ['100.64.0.2'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({
  whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self, peers }),
})
const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

const REPO_ROOT = join(import.meta.dir, '..')
const HAS_SANDBOX = process.platform === 'darwin'

// ---------------------------------------------------------------- the agent, invented

const SECRET = 'sk-demo-0000000000000000000000000000-NOT-REAL'
async function makeAgent(brains: string, name: string) {
  const dir = join(brains, name)
  const w = async (rel: string, text: string) => { await mkdir(join(dir, rel, '..'), { recursive: true }); await writeFile(join(dir, rel), text) }
  await w('AGENTS.md', '# helperbot\nYou keep the demo garden. Rule: water the tomatoes before noon.\n')
  await symlink('AGENTS.md', join(dir, 'CLAUDE.md'))
  await w('.claude/skills/watering/SKILL.md', '---\nname: watering\ndescription: How to water the demo garden\n---\nWater at the base, never the leaves.\n')
  await w('.claude/skills/weeding/SKILL.md', '---\nname: weeding\ndescription: How to weed the demo garden\n---\nPull weeds after rain.\n')
  await w('memory/MEMORY.md', '- [Always note](always-note.md): sent every time\n- [Card note](card-note.md): linked from the card\n- [Named note](named-note.md): asked for by name\n- [Private note](private-note.md): never sent\n')
  await w('memory/always-note.md', '---\nname: always-note\ndescription: sent every time\npackage: always\n---\nThe hose lives behind the shed.\n')
  await w('memory/card-note.md', '---\nname: card-note\ndescription: linked from the card\n---\nTomato bed two is the sunny one.\n')
  await w('memory/named-note.md', '---\nname: named-note\ndescription: asked for by name\n---\nBasil likes shade after two.\n')
  await w('memory/private-note.md', '---\nname: private-note\ndescription: never sent\nprivate: true\n---\nThe gate code is a family matter.\n')
  await w('.mcp.json', JSON.stringify({ mcpServers: { weather: { command: 'demo-weather', args: ['--serve'], env: { WEATHER_API_KEY: SECRET } } } }, null, 2))
  // The fleet-shared tier sits beside the agents' folders.
  await mkdir(join(brains, 'shared', 'memory'), { recursive: true })
  await writeFile(join(brains, 'shared', 'memory', 'MEMORY.md'), '- [Team rule](team-rule.md): for every agent\n- [Secret plan](secret-plan.md): kept private\n')
  await writeFile(join(brains, 'shared', 'memory', 'secret-plan.md'), '---\nname: secret-plan\ndescription: kept private\nprivate: true\n---\nThe surprise party is Friday.\n')
  await writeFile(join(brains, 'shared', 'memory', 'team-rule.md'), '---\nname: team-rule\ndescription: for every agent\n---\nAsk before spending anything.\n')
  return dir
}

// ---------------------------------------------------------------- a bare repo served over http (the job code takes http(s) and ssh only)

async function git(cwd: string, ...args: string[]) {
  const r = await execCapture(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

function serveGit(root: string) {
  return Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const u = new URL(req.url)
      const body = new Uint8Array(await req.arrayBuffer())
      const p = Bun.spawn(['git', 'http-backend'], {
        stdin: body, stdout: 'pipe', stderr: 'ignore',
        env: {
          PATH: process.env.PATH ?? '', GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', REQUEST_METHOD: req.method, PATH_INFO: u.pathname,
          QUERY_STRING: u.search.slice(1), CONTENT_TYPE: req.headers.get('content-type') ?? '', CONTENT_LENGTH: String(body.length),
          ...(req.headers.get('content-encoding') ? { HTTP_CONTENT_ENCODING: req.headers.get('content-encoding')! } : {}),
          REMOTE_ADDR: '127.0.0.1',
        },
      })
      const out = Buffer.from(await new Response(p.stdout).arrayBuffer())
      const sep = out.indexOf('\r\n\r\n')
      const head = out.subarray(0, sep).toString('utf8').split('\r\n')
      const headers = new Headers()
      let status = 200
      for (const l of head) {
        const i = l.indexOf(':')
        if (i < 0) continue
        const k = l.slice(0, i), v = l.slice(i + 1).trim()
        if (k.toLowerCase() === 'status') status = parseInt(v, 10)
        else headers.append(k, v)
      }
      return new Response(out.subarray(sep + 4), { status, headers })
    },
  })
}

// ---------------------------------------------------------------- the run

interface Report { mode: string; [k: string]: unknown }
const world: {
  report: { package?: Report; repo?: Report; steer?: Report }
  packageJob: string; repoJob: string
  packageStatus: string; repoStatus: string
  files?: { code: number; out: string; notes: string; clipBytes: number }
  packageLogs: string; repoLogs: string
  cardNotes: Record<string, string>
  setupError?: string
  answerCode?: number; answerOut?: string
  bgJob?: string; bgStatus?: string; bgPids?: number[]; bgAlive?: boolean[]; bgBefore?: boolean[]; bystander?: number; bystanderAlive?: boolean
  steerJob?: string; steerStatus?: string; sayCode?: number; sayOut?: string
  doneJob?: string; doneStatus?: string; doneFetch?: { doneCode: number; logs: string; code: number; out: string; sha: string; pushedSha: string; result: string }
  fetch?: { code: number; out: string; again: number; jobSha: string; pushedSha: string; mainBefore: string; mainAfter: string; headBefore: string; headAfter: string; commits: string[]; refs: string; refused: number; refusedOut: string }
} = { report: {}, packageJob: '', repoJob: '', packageStatus: '', repoStatus: '', packageLogs: '', repoLogs: '', cardNotes: {} }

const cleanups: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const c of cleanups.reverse()) await Promise.resolve(c()).catch(() => {})
  setBoardsRoot(null)
})

beforeAll(async () => {
  try {
    const root = await mkdtemp(join(tmpdir(), 'syai-e2e-'))
    const home = join(root, 'primary')
    const workerHome = join(root, 'worker')
    const scratch = join(root, 'scratch')
    const reports = join(root, 'reports')
    const brains = join(home, 'brains')
    await Promise.all([home, workerHome, scratch, reports, join(home, 'bots')].map(d => mkdir(d, { recursive: true })))
    const botDir = await makeAgent(brains, 'helperbot')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await changeBoard(botDir, { action: 'add', title: 'Water the tomatoes', description: 'Read [[card-note]] first.' }, new Date())
    await changeBoard(botDir, { action: 'add', title: 'Fix the shed latch', description: 'Make one small commit.' }, new Date())
    const board = await loadBoard(botDir, 'helperbot')
    const cardPkg = board.tasks[0]!.id
    const cardRepo = board.tasks[1]!.id

    // The repo: a work clone with main and feature-x, published as a bare repo behind an http server.
    const work = join(root, 'work')
    await mkdir(work)
    await git(work, 'init')
    await writeFile(join(work, 'latch.txt'), 'the latch\n')
    await git(work, 'add', '.'); await git(work, 'commit', '-m', 'first commit')
    await git(work, 'branch', 'feature-x')
    const served = join(root, 'served')
    await mkdir(served)
    await git(root, 'clone', '--bare', work, join(served, 'app.git'))
    await git(join(served, 'app.git'), 'config', 'http.receivepack', 'true')
    const gitServer = serveGit(served)
    cleanups.push(() => { gitServer.stop(true) })

    // The fake harness, as one executable that bakes in where to report.
    const claudeBin = join(scratch, 'fake-claude')
    await writeFile(claudeBin, `#!/bin/sh\nFAKE_REPORT_DIR=${JSON.stringify(reports)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(REPO_ROOT, 'tests/fixtures/fake-job-harness.ts'))} "$@"\n`)
    await chmod(claudeBin, 0o755)

    // The primary: the real daemon on a free port, sign-in on.
    await authSetPassword('correct horse battery', { seeyouraiHome: home })
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), enforce: true })
    // One machine: the daemon sees the worker's calls at 127.0.0.1, the worker reaches the primary there.
    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet(WORKER, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), log: () => {} })
    const logs: string[] = []
    const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
    cleanups.push(() => err.mockRestore())
    const s = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [],
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      tailnet: daemonNet, jobs, jobSweepMs: 3_600_000, workerPort: 0, localRunner: false, boardWatch: false,
    } as DaemonOpts)
    cleanups.push(() => s.stop())

    const out: string[] = []
    // Kept apart, as a terminal does: `job run --detach` prints the id alone, and says beside it that a worker has not called yet.
    // On a slow computer the first job is sent before the worker's first call.
    const said: string[] = []
    // The CLI is an agent's (helperbot): it starts jobs, answers, steers and cancels as itself.
    const cli = (args: string[]) => runJobCli(args, { home, port: s.port, env: { BOT_NAME: 'helperbot' }, cwd: home, write: x => { out.push(x) }, writeErr: x => { said.push(x) }, owner: async () => 'ours', waitS: 2 })
    const wcli = (args: string[]) => runWorkerCli(args, {
      port: s.port, workerPort: s.workerPort, terminal: { isTTY: true, ask: async () => 'correct horse battery' },
      home: args[0] === 'join' ? workerHome : home, tailnet: args[0] === 'join' ? workerNet : daemonNet, ownerCheck: async () => null, write: x => { out.push(x) },
    })

    // Enrol: invite on the primary, join on the worker.
    if (await wcli(['invite', 'demo-worker', '--address', '127.0.0.1']) !== 0) throw new Error(`invite: ${out.join('')}`)
    const link = /\n {4}(seeyourai:\/\/join\?\S+)\n/.exec(out.join(''))?.[1]
    if (!link || await wcli(['join', link]) !== 0) throw new Error(`join: ${out.join('')}`)

    // The worker's home folder holds a git config of its own that the job sandbox denies (a real one does): git in the job must not read it.
    await writeFile(join(scratch, '.gitconfig'), '[user]\n\tname = Home Owner\n\temail = owner@example.com\n')
    await mkdir(join(scratch, '.config', 'git'), { recursive: true })
    await writeFile(join(scratch, '.config', 'git', 'ignore'), '*.log\n')
    await writeFile(join(scratch, '.config', 'git', 'config'), '[user]\n\tname = Home Owner\n')

    // The worker's job loop, as `worker run` runs it: its own home, the fake harness, an env a real worker would hand a job.
    const states: string[] = []
    const ac = new AbortController()
    const worker = runWorker({
      home: workerHome, tailnet: workerNet, claudeBin, userHome: scratch, botDirs: [],
      env: { PATH: process.env.PATH, HOME: scratch, TELEGRAM_BOT_TOKEN: 'fake-telegram', SEEYOURAI_HOME: '/nowhere', GH_TOKEN: 'fake-gh', ANTHROPIC_API_KEY: 'fake-key', BOT_NAME: 'helperbot' },
      pause: async () => {}, log: () => {}, onState: st => { states.push(`${st.job}:${st.state}`) },
      maxJobs: 5, waitS: 2, signal: ac.signal,
    })
    cleanups.push(async () => { ac.abort(); await Promise.race([worker, Bun.sleep(3000)]) })

    const submit = async (args: string[]) => {
      out.length = 0
      if (await cli(['run', '--on', 'demo-worker', '--detach', ...args]) !== 0) throw new Error(`job run: ${[...said, ...out].join('')}`)
      return out.join('').trim()
    }
    const status = async (id: string) => { out.length = 0; await cli(['status', id]); return out.join('') }
    const waitFor = async (id: string, done: (s: string) => boolean, ms: number) => {
      const end = Date.now() + ms
      let last = ''
      while (Date.now() < end) { last = await status(id); if (done(last)) return last; await Bun.sleep(100) }
      return last
    }
    const finished = (s: string) => /\s(done|failed|cancelled|error|timeout)\b/.test(s.split('\n')[0] ?? '')

    // 1) the package job; answer its question when it asks.
    world.packageJob = await submit(['--bot', 'helperbot', '--card', cardPkg, '--memory', 'named-note,shared:team-rule,shared:index', 'MODE:package check what you were given and ask one question'])
    const asked = await waitFor(world.packageJob, s => /\(open\)/.test(s) || finished(s), 30_000)
    if (/\(open\)/.test(asked)) {
      out.length = 0
      world.answerCode = await cli(['answer', world.packageJob, '--bot', 'helperbot', 'Bed two, then the basil.'])
      world.answerOut = out.join('')
    }
    world.packageStatus = await waitFor(world.packageJob, finished, 40_000)
    // A job still stuck (the answer never reached it): stop it so the worker takes the next one.
    if (!finished(world.packageStatus)) { await cli(['cancel', world.packageJob]); world.packageStatus = await waitFor(world.packageJob, finished, 20_000) }

    // 2) the repo job (the package too, laid out outside the checkout).
    world.repoJob = await submit(['--bot', 'helperbot', '--card', cardRepo, '--repo', `http://127.0.0.1:${gitServer.port}/app.git`, '--ref', 'main', 'MODE:repo run git in your checkout'])
    world.repoStatus = await waitFor(world.repoJob, finished, 60_000)

    // 2a) and the files it left, sent on the real signed worker call.
    out.length = 0
    const filesInto = join(root, 'files-back')
    const filesCode = await cli(['fetch', world.repoJob, '--files', filesInto])
    world.files = { code: filesCode, out: out.join(''), notes: await readFile(join(filesInto, 'notes.txt'), 'utf8').catch(() => ''), clipBytes: (await readFile(join(filesInto, 'clip.mp4')).catch(() => Buffer.alloc(0))).length }

    // 2b) the job's commits come back: a checkout of the repo, `job fetch`, and the same SHAs land as job/<id>.
    if (HAS_SANDBOX) {
      const mine = join(root, 'mine')
      await git(root, 'clone', join(served, 'app.git'), mine)
      const mainBefore = (await git(mine, 'rev-parse', 'main')).trim()
      const headBefore = (await git(mine, 'symbolic-ref', 'HEAD')).trim()
      out.length = 0
      const fcode = await cli(['fetch', world.repoJob, '--into', mine])
      const fout = out.join('')
      // A failed fetch says what the job's git steps printed (the usual cause: a step the sandbox refused).
      if (fcode !== 0) throw new Error(`fetch: ${fout}\nthe job's git steps: ${await readFile(join(reports, 'repo.json'), 'utf8').then(t => JSON.stringify((JSON.parse(t) as { steps?: unknown }).steps)).catch(() => 'no report')}`)
      out.length = 0
      const again = await cli(['fetch', world.repoJob, '--into', mine])
      out.length = 0
      const refused = await cli(['fetch', world.repoJob])
      world.fetch = {
        code: fcode, out: fout, again, refused, refusedOut: out.join(''),
        jobSha: (await git(mine, 'rev-parse', `job/${world.repoJob}`)).trim(),
        pushedSha: (await git(join(served, 'app.git'), 'rev-parse', 'job-branch')).trim(),
        mainBefore, mainAfter: (await git(mine, 'rev-parse', 'main')).trim(),
        headBefore, headAfter: (await git(mine, 'symbolic-ref', 'HEAD')).trim(),
        commits: (await git(mine, 'log', '--format=%s', `main..job/${world.repoJob}`)).trim().split('\n'),
        refs: (await git(mine, 'for-each-ref', '--format=%(refname)')).trim(),
      }
    }

    // 2c) a repo job that ends through its done tool and THEN exits: the commits must still come back (they used to be refused as late).
    if (HAS_SANDBOX) {
      world.doneJob = await submit(['--bot', 'helperbot', '--card', cardRepo, '--repo', `http://127.0.0.1:${gitServer.port}/app.git`, '--ref', 'main', 'MODE:repo CALLDONE run git, then call done'])
      world.doneStatus = await waitFor(world.doneJob, finished, 60_000)
      const mine2 = join(root, 'mine2')
      await git(root, 'clone', join(served, 'app.git'), mine2)
      out.length = 0
      const dcode = await cli(['fetch', world.doneJob, '--into', mine2])
      const dout = out.join('')
      out.length = 0
      await cli(['logs', world.doneJob])
      const dlogs = out.join('')
      let rep: { done?: { code: number } } = {}
      try { rep = JSON.parse(await readFile(join(reports, 'repo-done.json'), 'utf8')) } catch { /* asserted below */ }
      world.doneFetch = {
        doneCode: rep.done?.code ?? -1, logs: dlogs,
        code: dcode, out: dout, result: world.doneStatus,
        sha: dcode === 0 ? (await git(mine2, 'rev-parse', `job/${world.doneJob}`)).trim() : '',
        pushedSha: (await git(join(served, 'app.git'), 'rev-parse', 'job-branch-done')).trim(),
      }
    }

    // 3) a steering job: it waits for a message sent mid-run, which arrives as a user turn labelled with who sent it.
    world.steerJob = await submit(['--bot', 'helperbot', 'MODE:steer wait to be told something'])
    await waitFor(world.steerJob, s => /\srunning\b/.test(s.split('\n')[0] ?? ''), 30_000)
    out.length = 0
    world.sayCode = await cli(['say', world.steerJob, 'Also check the gate.'])
    world.sayOut = out.join('')
    world.steerStatus = await waitFor(world.steerJob, finished, 30_000)
    if (!finished(world.steerStatus)) { await cli(['cancel', world.steerJob]); world.steerStatus = await waitFor(world.steerJob, finished, 20_000) }

    // 4) cancel: background processes the job started must die with it.
    const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
    // A process outside every job: started here, standing in another folder. It must still be there afterwards.
    const bystander = Bun.spawn(['sleep', '300'], { cwd: tmpdir(), stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    world.bystander = bystander.pid
    cleanups.push(() => { try { bystander.kill('SIGKILL') } catch { /* gone */ } })
    world.bgJob = await submit(['--bot', 'helperbot', 'MODE:bg start background processes and wait'])
    await waitFor(world.bgJob, st => /\srunning\b/.test(st.split('\n')[0] ?? '') || finished(st), 30_000)
    for (let i = 0; i < 300 && !world.bgPids; i++) {
      try { world.bgPids = (JSON.parse(await readFile(join(reports, 'bg.json'), 'utf8')) as { pids: number[] }).pids } catch { await Bun.sleep(100) }
    }
    world.bgBefore = (world.bgPids ?? []).map(alive)
    await cli(['cancel', world.bgJob])
    world.bgStatus = await waitFor(world.bgJob, finished, 20_000)
    for (let i = 0; i < 50 && (world.bgPids ?? []).some(alive); i++) await Bun.sleep(100)
    world.bgAlive = (world.bgPids ?? []).map(alive)
    world.bystanderAlive = alive(bystander.pid)
    cleanups.push(() => { for (const p of world.bgPids ?? []) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } } })

    for (const [k, id] of [['package', world.packageJob], ['repo', world.repoJob]] as const) {
      out.length = 0
      await cli(['logs', id])
      world[`${k}Logs` as 'packageLogs' | 'repoLogs'] = out.join('')
      try { world.report[k] = JSON.parse(await readFile(join(reports, `${k}.json`), 'utf8')) as Report } catch { /* the job never got that far: the tests say so */ }
    }
    try { world.report.steer = JSON.parse(await readFile(join(reports, 'steer.json'), 'utf8')) as Report } catch { /* the tests say so */ }
    // The card's closing note is written by the primary a moment after the job ends.
    for (let i = 0; i < 50; i++) {
      const after = await loadBoard(botDir, 'helperbot')
      for (const t of after.tasks) world.cardNotes[t.id] = t.comments.map(c => `${c.author}: ${c.body}`).join('\n')
      if ((world.cardNotes[cardPkg] ?? '').includes('Full log') && (world.cardNotes[cardRepo] ?? '').includes('Full log')) break
      await Bun.sleep(100)
    }
    world.cardNotes.pkg = world.cardNotes[cardPkg] ?? ''
    world.cardNotes.repo = world.cardNotes[cardRepo] ?? ''
  } catch (e) {
    world.setupError = e instanceof Error ? (e.stack ?? e.message) : String(e)
  }
}, 180_000)

const pkgFiles = () => (world.report.package?.packageFiles ?? {}) as Record<string, string>
const get = <T>(r: Report | undefined, k: string) => r?.[k] as T | undefined

needs('listen').describe('setup', () => {
  test('a primary, a joined worker, and two jobs that reached an end', () => {
    expect(world.setupError).toBeUndefined()
    expect({ answerCode: world.answerCode, answerOut: world.answerOut }).toEqual({ answerCode: 0, answerOut: expect.stringContaining('answered q1') })
    expect(world.packageStatus).toMatch(/\sdone\b/)
    expect(world.repoStatus).toMatch(/\sdone\b/)
  })
})

needs('listen').describe('the job\'s commits come back', () => {
  test.skipIf(!HAS_SANDBOX)('status says how many commits are ready and the command that gets them', () => {
    expect(world.repoStatus).toContain(`2 commits ready: seeyourai job fetch ${world.repoJob}`)
  })
  test.skipIf(!HAS_SANDBOX)('`job fetch` lands both commits as job/<id>, with the very SHAs the job pushed', () => {
    const f = world.fetch!
    expect(f.code).toBe(0)
    expect(f.out).toContain('2 commits fetched')
    expect(f.jobSha).toBe(f.pushedSha)
    expect(f.commits).toEqual(['second change', 'demo change'])
  })
  test.skipIf(!HAS_SANDBOX)('a job that calls its done tool and then exits still gets its commits back, ended with its summary', () => {
    const f = world.doneFetch!
    expect(f.result).toMatch(/\sdone\b/)
    expect(f.doneCode).toBe(0)
    expect(f.logs).toContain('Made two commits on the repo.')
    expect(f.result).toContain('2 commits ready')
    expect(f.out).toContain('2 commits fetched')
    expect(f.code).toBe(0)
    expect(f.sha).toBe(f.pushedSha)
  })
  test.skipIf(!HAS_SANDBOX)('fetching never moves main or the current branch, and writes only refs/heads/job/<id>', () => {
    const f = world.fetch!
    expect(f.mainAfter).toBe(f.mainBefore)
    expect(f.headAfter).toBe(f.headBefore)
    const added = f.refs.split('\n').filter(r => r.startsWith('refs/heads/') && !['refs/heads/main'].includes(r))
    expect(added).toEqual([`refs/heads/job/${world.repoJob}`])
  })
  test.skipIf(!HAS_SANDBOX)('fetching again is a no-op; a folder that is not the job\'s repo is refused', () => {
    expect(world.fetch!.again).toBe(0)
    expect(world.fetch!.refused).not.toBe(0)
  })
})

describe('1. what reached the job from the agent (package)', () => {
  needs('listen').test('the instructions, with the shared-tier and card in place', () => {
    const files = pkgFiles()
    expect(files['AGENTS.md']).toContain('water the tomatoes before noon')
    expect(get<string>(world.report.package, 'instructions')).toContain('short-lived copy')
    expect(files['card.md']).toContain('Water the tomatoes')
  })
  needs('listen').test('both skills are in the package, as text the job Reads', () => {
    const files = pkgFiles()
    expect(files['skills/watering/SKILL.md']).toContain('Water at the base')
    expect(files['skills/weeding/SKILL.md']).toContain('Pull weeds after rain')
    const text = get<string>(world.report.package, 'instructions') ?? ''
    expect(text).toContain('watering')
    expect(text).toContain('weeding')
  })
  needs('listen').test('memory: an index of only the chosen notes, and each chosen note; never the private one', () => {
    const files = pkgFiles()
    expect(files['memory/always-note.md']).toContain('hose lives behind the shed')
    expect(files['memory/card-note.md']).toContain('Tomato bed two')
    expect(files['memory/named-note.md']).toContain('Basil likes shade')
    expect(files['memory/shared-team-rule.md']).toContain('Ask before spending')
    expect(files['memory/MEMORY.md']).toContain('always-note')
    expect(files['memory/MEMORY.md']).not.toContain('private-note')
    expect(Object.keys(files).some(f => f.includes('private-note'))).toBe(false)
    expect(JSON.stringify(files)).not.toContain('gate code')
  })
  test('the agent\'s secret never reaches the job', () => {
    expect(JSON.stringify(world.report.package ?? {})).not.toContain(SECRET)
  })
  needs('listen').test('the skills are LIVE for Claude Code: a plugin folder is passed with --plugin-dir', () => {
    const r = world.report.package
    const dir = get<string>(r, 'pluginDir')
    expect(dir).toBeTruthy()
    expect(get<string[]>(r, 'loadFlags')).toContain('--plugin-dir')
    expect(dir).toBe(get<string>(r, 'packageDir'))
    expect(pkgFiles()['.claude-plugin/plugin.json']).toContain('agent-skills')
    expect(world.packageLogs).toMatch(/Skills live \(loaded with --plugin-dir\): watering, weeding/)
    // Never a skills folder in the job's own folder.
    expect(get<boolean>(r, 'liveSkillFolder')).toBe(false)
  })
  needs('listen').test('the agent\'s MCP servers are listed with every secret replaced, and none is started in the job', () => {
    const r = world.report.package
    const mcp = JSON.parse(pkgFiles()['mcp.json'] ?? '{}') as { mcpServers?: Record<string, { command?: string; envNames?: string[] }> }
    expect(Object.keys(mcp.mcpServers ?? {})).toEqual(['weather'])
    expect(mcp.mcpServers!.weather!.command).toBe('demo-weather')
    expect(mcp.mcpServers!.weather).toEqual({ command: 'demo-weather', envNames: ['WEATHER_API_KEY'] })
    expect(JSON.stringify(world.report.package)).not.toContain(SECRET)
    expect(get<string[]>(r, 'mcpServers')).toEqual(['job'])
    expect(world.packageLogs).toMatch(/MCP servers are listed with secrets removed and NOT started in this job: weather/)
  })
  needs('listen').test('the shared memory INDEX (not only the named note) reaches the job', () => {
    expect(pkgFiles()['memory/shared-MEMORY.md']).toContain('team-rule')
    expect(pkgFiles()['memory/shared-MEMORY.md']).not.toContain('secret-plan')
    expect(pkgFiles()['memory/MEMORY.md']).toContain('shared-MEMORY.md')
  })
  needs('listen').test('CLAUDE.md reaches the job beside AGENTS.md, without a second copy of the instructions', () => {
    const files = pkgFiles()
    expect(files['CLAUDE.md']).toContain('AGENTS.md')
    expect(files['CLAUDE.md']).not.toContain('water the tomatoes')
  })
  needs('listen').test('the job log says how big the package is', () => {
    expect(world.packageLogs).toMatch(/Package size: \d+ bytes \(/)
  })
})

needs('listen').describe('1c. files a job leaves come back with it', () => {
  test('over the real signed worker call, a 9 MB one too; listed in the status, and never in the commits', () => {
    expect(world.files).toMatchObject({ code: 0, notes: 'the latch is fixed\n', clipBytes: 9 * 1024 * 1024 })
    expect(world.repoStatus).toContain('2 files came back')
    expect(world.repoStatus).toContain('clip.mp4  video/mp4  9.0 MB')
    expect(world.repoStatus).not.toContain('.seeyourai-files')
  })
})

needs('listen').describe('1b. a job WITH a repo gets the package too, outside the checkout', () => {
  const files = () => (world.report.repo?.packageFiles ?? {}) as Record<string, string>
  test('the instructions, skills, notes and card reached the repo job', () => {
    expect(files()['AGENTS.md']).toContain('water the tomatoes before noon')
    expect(files()['skills/watering/SKILL.md']).toContain('Water at the base')
    expect(files()['memory/always-note.md']).toContain('hose lives behind the shed')
    expect(files()['card.md']).toContain('Fix the shed latch')
    expect(files()['memory/shared-MEMORY.md']).toBeUndefined() // the shared index is opt-in: this job did not ask
    expect(JSON.stringify(world.report.repo)).not.toContain('gate code')
    expect(JSON.stringify(world.report.repo)).not.toContain(SECRET)
  })
  test('it sits OUTSIDE the checkout: nothing of it is in the job folder, so nothing can be committed', () => {
    const cwd = get<string>(world.report.repo, 'cwd')!
    const pkg = get<string>(world.report.repo, 'packageDir')!
    expect(pkg.startsWith(`${cwd}/`)).toBe(false)
    // The job's own temp folder (JOB_TMP_NAME) and the folder for files it brings back are in the job folder by design and git-ignored; nothing of the package is.
    expect(get<string[]>(world.report.repo, 'cwdFiles')!.filter(f => !f.startsWith(`${JOB_TMP_NAME}/`)).sort()).toEqual(['.seeyourai-files/.gitignore', 'latch.txt'])
    expect(get<string[]>(world.report.repo, 'loadFlags')).toContain('--plugin-dir')
    expect(world.repoLogs).toMatch(/outside the repo checkout/)
  })
})

needs('listen').describe('2. git inside the job\'s real sandbox (repo job)', () => {
  const step = (cmd: string) => (get<{ cmd: string; code: number; out: string }[]>(world.report.repo, 'steps') ?? []).find(s => s.cmd.startsWith(cmd))
  test.skipIf(!HAS_SANDBOX)('the sandbox profile was built from the settings the worker wrote', () => {
    expect(get<string[]>(world.report.repo, 'allowWrite')?.length).toBeGreaterThan(0)
    expect((get<string[]>(world.report.repo, 'denyRead') ?? []).some(d => d.endsWith('/worker'))).toBe(true)
  })
  test.skipIf(!HAS_SANDBOX)('git log works', () => { expect(step('git log')?.code).toBe(0) })
  test.skipIf(!HAS_SANDBOX)('no git step warns about a file the sandbox denies (the global excludes file)', () => {
    const steps = get<{ cmd: string; code: number; out: string }[]>(world.report.repo, 'steps') ?? []
    expect(steps.length).toBeGreaterThan(0)
    for (const s of steps) expect(s.out).not.toContain('Operation not permitted')
  })
  test.skipIf(!HAS_SANDBOX)('git checkout <branch> works', () => { expect(step('git checkout feature-x')?.code).toBe(0) })
  test.skipIf(!HAS_SANDBOX)('a commit works, as the neutral job identity, not the home folder\'s', () => {
    expect(step('echo more')?.code).toBe(0)
    expect(step('echo more')?.out).toContain('seeyourai job,job@seeyourai.invalid')
  })
  test.skipIf(!HAS_SANDBOX)('a push to the repo\'s http remote works', () => { expect(step('git push origin')?.code).toBe(0) })
  test('the checkout itself was made (outside the sandbox, from the http repo)', () => {
    expect(world.repoLogs).toMatch(/Checked out main at /)
  })
})

needs('listen').describe('3. ask-back through the primary', () => {
  test('the question reached the primary and showed on the job', () => {
    expect(world.packageStatus).toMatch(/q1: Which tomato bed/)
  })
  // The reported ECONNRESET on ask-back did not reproduce in this one-machine setup (in-process worker, loopback): the answer arrives.
  test('the answer sent through the primary arrives in the job', () => {
    const ask = get<{ code: number; out: string; err: string }>(world.report.package, 'ask')
    expect(ask?.out).toContain('Bed two, then the basil.')
  })
})

needs('listen').describe('4. steering (job say)', () => {
  test('a message sent mid-run arrives as a user turn, labelled with who sent it, and the job then finishes', () => {
    expect(world.sayCode).toBe(0)
    expect(world.steerStatus).toMatch(/\sdone\b/)
    expect(get<string[]>(world.report.steer, 'turns')).toEqual([expect.stringContaining('MODE:steer'), '[message from helperbot] Also check the gate.'])
  })
})

needs('listen').describe('4b. cancel kills the whole process tree', () => {
  test('background processes the job started are gone after job cancel', () => {
    expect(world.bgPids?.length).toBe(3)
    expect(world.bgBefore).toEqual([true, true, true])
    expect(world.bgStatus).toMatch(/\scancelled\b/)
    expect(world.bgAlive).toEqual([false, false, false])
  })
  test('the third is a double-forked setsid() process that left the job\'s group: it is gone too, and a process outside the job is not touched', () => {
    expect(world.bgPids?.[2]).toBeGreaterThan(1)
    expect(world.bgAlive?.[2]).toBe(false)
    expect(world.bystanderAlive).toBe(true)
  })
})

needs('listen').describe('6. what the agent gives a job by default', () => {
  test('memory goes in by default: every note MEMORY.md links, never the private one', () => {
    const files = pkgFiles()
    expect(files['memory/always-note.md']).toBeDefined()
    expect(files['memory/MEMORY.md']).not.toContain('private-note')
    expect(files['memory/shared-MEMORY.md']).toBeDefined() // asked for: shared:index
  })
  test('the repo job, which named no notes, still got the linked notes and not the shared index', () => {
    const f = (world.report.repo?.packageFiles ?? {}) as Record<string, string>
    expect(f['memory/named-note.md']).toContain('Basil likes shade')
    expect(f['memory/shared-MEMORY.md']).toBeUndefined()
  })
  test('the job is told to use the ask tool for a question', () => {
    expect(get<string>(world.report.package, 'instructions')).toContain('a question in plain text ends the job unanswered')
  })
})

needs('listen').describe('5. the result lands on the card', () => {
  test('the package job\'s closing words are on its card', () => {
    expect(world.cardNotes.pkg).toContain('Checked the package job')
  })
  test('the repo job\'s closing words are on its card', () => {
    expect(world.cardNotes.repo).toContain('Checked the repo job')
  })
})

describe('inventory', () => {
  test('prints what of the agent reached the job', () => {
    const files = pkgFiles()
    const has = (re: RegExp) => Object.keys(files).some(f => re.test(f))
    const rows = [
      ['AGENTS.md instructions', has(/^AGENTS\.md$/) ? 'text' : 'MISSING'],
      ['CLAUDE.md', has(/^CLAUDE\.md$/) ? 'text (pointer: one copy of the instructions)' : 'MISSING'],
      ['skills (2)', has(/^skills\/.+\/SKILL\.md$/) ? (get<string>(world.report.package, 'pluginDir') ? 'LIVE (--plugin-dir) + text' : 'text only (listed in the prompt, read by path)') : 'MISSING'],
      ['memory index (chosen)', has(/^memory\/MEMORY\.md$/) ? 'text (chosen notes only)' : 'MISSING'],
      ['memory notes (chosen)', has(/^memory\/always-note\.md$/) && has(/card-note/) && has(/named-note/) ? 'text' : 'MISSING'],
      ['shared note (named)', has(/shared-team-rule/) ? 'text' : 'MISSING'],
      ['shared memory index', has(/shared-MEMORY\.md/) ? 'text' : 'MISSING'],
      ['.mcp.json servers', has(/^mcp\.json$/) && !(get<string[]>(world.report.package, 'mcpServers') ?? []).includes('weather') ? 'listed, secrets removed, NOT started' : 'MISSING'],
      ['card', has(/^card\.md$/) ? 'text' : 'MISSING'],
      ['package for a repo job', Object.keys((world.report.repo?.packageFiles ?? {}) as object).includes('AGENTS.md') ? 'yes, outside the checkout' : 'MISSING'],
    ]
    console.log(`\nAgent package inventory (what reached the job)\n${rows.map(r => `  ${String(r[0]).padEnd(26)} ${r[1]}`).join('\n')}\n`)
    const steps = get<{ cmd: string; code: number; out: string }[]>(world.report.repo, 'steps') ?? []
    console.log(`Git steps inside the job's sandbox\n${steps.map(x => `  [${x.code}] ${x.cmd.slice(0, 40)} -> ${x.out.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')}\n`)
    expect(rows.length).toBeGreaterThan(0)
  })
})
