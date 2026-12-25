// bun tools/perf/daemon-busy.ts [--seconds N] [--jobs N] [--running N] [--record-kb N] [--log-kb N] [--clones N] [--only idle,workers,dashboard,usage,list,transcripts,routes] [--route TEXT] [--whole-list] [--profile] [--json] [--bundle-kb N] [--keep]
//
// What the dashboard service reads and starts on a busy, made-up machine: 12 agents, a jobs folder of
// about 2,300 files (840 job records, 780 event logs, 660 commit bundles; --jobs, --running and --record-kb
// make it another size, with the logs and bundles in proportion) and 200 folders of Claude Code
// transcripts. The real service (startDaemon, with its real timers) runs in a child process with a clean
// environment (HOME, PATH and SEEYOURAI_HOME inside a temp folder); nothing listens on a port: its
// request handler is called directly. tools/perf/count-io.ts counts every file call and every process
// it starts, by the source file that asked.
//
// Windows (--only names the ones to run), each N seconds (default 60): idle; workers asking for jobs while the
// running ones report; a dashboard open on Home (its polls at their own pace); the Usage page open (it asks for
// everything at once, each minute); `job list` called back to back (10 calls); new transcript folders appearing
// (50 a minute); and `routes`: what the pages ask for, one call at a time, with what each costs
// (--route: only those with this text in them).
// Prints one table per window. On a Mac the memory is the kernel's own numbers for the process (`footprint`), with
// the true peak inside the window; on Linux its own pages, elsewhere resident memory, looked at twice a second.
// --profile adds what the processor time went to and what the heap holds; --json prints the windows as data.
// The size of a large, long-used install: --jobs 3260 --running 22 --record-kb 32 --log-kb 500 --seconds 30.
// Every name and number in it is invented.

import { heapStats } from 'bun:jsc'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { localJobs } from '../../src/commands/web-routes.ts'
import { digest } from '../../src/lib/core/secrets.ts'
import { newTaskFile } from '../../src/board/app.ts'
import { escapeCwd } from '../../src/lib/core/transcript.ts'
import { writeExampleSession } from '../capacity/example-tree.ts'
import { stageEnv, stagePaths, type StagePaths } from '../capacity/stage.ts'

const MIN = 60_000
const H = 60 * MIN
const DAY = 24 * H
const AGENTS = ['helperbot', 'notesbot', 'buildbot', 'gardenbot', 'docsbot', 'testbot', 'mailbot', 'calendarbot', 'shopbot', 'travelbot', 'readerbot', 'photobot']
const WORKER = 'demo-linux'
const LOCAL = 'this-computer'
/** Every enrolled worker; the open jobs are all on the first. */
const WORKERS = [WORKER, 'demo-mac', 'demo-host', 'demo-spare']
/** A line of a running job's log: a command and the start of what it printed. */
const LOG_LINE = `${JSON.stringify({ type: 'tool', text: `Example command: ${'an example line of output ✓ '.repeat(12)}` })}\n`
/** The open jobs' key, for the window in which their worker reports. */
const JOB_KEY = 'an-invented-job-key-for-this-tool'

const args = process.argv.slice(2)
const flag = (name: string, fallback: number): number => { const v = args.includes(name) ? Number(args[args.indexOf(name) + 1]) : NaN; return v > 0 ? v : fallback }
const seconds = flag('--seconds', 60)
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1]!.split(',') : null
/** What `seeyourai job list` asks for (--whole-list: every record whole, as older ones ask). */
const JOB_LIST = args.includes('--whole-list') ? '/api/jobs' : '/api/jobs?limit=20'
/** Job records, the open ones among them (three of those are queued), and the least size of a finished record. */
const JOBS = flag('--jobs', 840)
const OPEN_JOBS = Math.min(JOBS, flag('--running', 10))
const RECORD_KB = flag('--record-kb', 0)
/** The least size of a running job's event log (the store keeps at most 1 MB of one). */
const LOG_KB = flag('--log-kb', 0)
/** What the processor time went to, by function, and what the heap holds (costs a little time itself). */
const PROFILE = args.includes('--profile')
/** The windows as data, with the heap, for a test (tests/service-size.test.ts). */
const JSON_OUT = args.includes('--json')
const BUNDLE_KB = flag('--bundle-kb', 40)
const ROUTE = args.includes('--route') ? args[args.indexOf('--route') + 1]! : ''
/** Finished clones among the records (their sessions are looked up for the usage pages). */
const CLONES = flag('--clones', 40)

// ------------------------------------------------------------------ the made-up machine

function writeMachine(p: StagePaths, now: number, keyHash: string): void {
  mkdirSync(p.botsDir, { recursive: true })
  const declared = join(p.home, 'bots')
  mkdirSync(declared, { recursive: true })
  AGENTS.forEach((b, bi) => {
    const dir = join(p.botsDir, b)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b}\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `# ${b} memory\n`)
    writeFileSync(join(declared, `${b}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
    const tasks = join(dir, 'backlog', 'tasks')
    mkdirSync(tasks, { recursive: true })
    mkdirSync(join(dir, 'backlog', 'drafts'), { recursive: true })
    const prefix = b.slice(0, 3)
    writeFileSync(join(dir, 'backlog', 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n`)
    const cards = bi < 3 ? 200 : 40
    for (let i = 0; i < cards; i++) {
      const id = `${prefix.toUpperCase()}-${i + 1}`
      writeFileSync(join(tasks, `${id.toLowerCase()} - Example card ${i + 1}.md`), newTaskFile({
        id, title: `Example card ${i + 1}`, status: i % 10 === 0 ? 'In Progress' : i % 3 === 0 ? 'To Do' : 'Done', assignee: [`@${b}`], labels: [], ordinal: (i + 1) * 1000,
        description: 'A made-up card.\n\n- one\n- two\n',
      }, new Date(now - (i + 1) * H)))
    }
    // What the board logged, and its usage ledger: 1,200 slices of the agent's own turns (the jobs add theirs below).
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    const first = `${prefix.toUpperCase()}-1`
    writeFileSync(join(dir, '.watchdog', 'board-feed.jsonl'), `${JSON.stringify({ ts: new Date(now - 20 * DAY).toISOString(), bot: b, id: first, title: 'Example card 1', kind: 'status', from: 'To Do', to: 'In Progress', by: 'bot' })}\n`)
    let ledger = ''
    for (let i = 0; i < 1200; i++) {
      const at = Math.floor((now - 20 * DAY) / (5 * MIN)) * 5 * MIN + i * 15 * MIN
      ledger += `${JSON.stringify({ key: `turns:${b}:example-session-${i % 12}:${at}:${first}`, card: first, agent: b, kind: 'turns', source: 'chat', at: new Date(at + 5 * MIN).toISOString(), model: 'claude-opus-5', tokens: { input: 100, output: 900, cacheRead: 40_000, cacheWrite: 3000 }, costUsd: 0.05, where: { kind: 'session', host: 'demo-mac' } })}\n`
    }
    writeFileSync(join(dir, 'backlog', 'usage.jsonl'), ledger)
    const threads = join(p.home, 'channels', b, 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    let t = ''
    for (let i = 0; i < 300; i++) t += JSON.stringify({ id: `m${String(i + 1).padStart(6, '0')}`, direction: i % 2 ? 'out' : 'in', text: `Example message ${i + 1}`, ts: new Date(now - (300 - i) * 5 * MIN).toISOString() }) + '\n'
    writeFileSync(join(threads, 'main.jsonl'), t)
  })

  // The workers enrolled (made-up keys).
  const auth = join(p.home, 'auth')
  mkdirSync(auth, { recursive: true })
  const publicKey = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  writeFileSync(join(auth, 'workers.json'), JSON.stringify({ workers: WORKERS.map((name, n) => ({ name, tokenHash: randomBytes(32).toString('base64url'), nodeId: `nDEMO${n + 1}`, publicKey: publicKey(), createdAt: now - 40 * DAY })), invites: [] }))

  // The jobs folder: JOBS records (840), 13 of 14 with an event log (780), 11 of 14 with a bundle (660), over the last 25 days.
  const logs = Math.round(JOBS * 13 / 14)
  const bundles = Math.round(JOBS * 11 / 14)
  const jobs = join(p.home, 'jobs')
  mkdirSync(jobs, { recursive: true })
  const prompt = 'Task EXA-1: an example task with a few lines of brief.\n'.repeat(30)
  for (let i = 0; i < JOBS; i++) {
    const id = `j-${(1_000_000_000 + i).toString(36)}`
    const open = i >= JOBS - OPEN_JOBS
    // An open one is minutes old, so none reaches its time limit while this measures.
    const created = now - (open ? (JOBS - i) * 10_000 : Math.round((25 * DAY * (JOBS - i)) / JOBS))
    const agent = AGENTS[i % AGENTS.length]!
    const status = open ? (i >= JOBS - 3 ? 'queued' : 'running') : i % 9 === 0 ? 'failed' : 'done'
    const worker = !open && i % 4 === 0 ? LOCAL : WORKER
    const running = open && i < JOBS - 3
    const events = running && LOG_KB ? Math.ceil((LOG_KB * 1024) / LOG_LINE.length) : i < logs ? 20 + (i % 7) * 40 : 0
    const job: Record<string, unknown> = {
      id, worker, prompt, repo: '/demo/repo', status, createdAt: created, timeoutSec: 1800, seq: events ? 1 : 0, events, eventBytes: events * (running && LOG_KB ? LOG_LINE.length + 24 : 120),
      askedBy: agent, agent, runner: 'claude-code', billing: 'plan', harness: 'claude',
      ...(status !== 'queued' ? { claimedAt: created + 2000, startedAt: created + 4000, beatAt: open ? now - 5000 : created + 20 * MIN, jobKeyHash: open ? keyHash : undefined } : {}),
      ...(open ? {} : { endedAt: created + 20 * MIN, result: 'Finished the example task.\nAll checks passed.', exitCode: 0, outcome: status === 'done' ? 'done' : 'failed' }),
      ...(i % 3 === 0 ? { card: { bot: agent, id: `${agent.slice(0, 3).toUpperCase()}-${(i % 40) + 1}`, written: events, noteAt: 0, started: true, closed: !open }, workKind: 'build', notice: { state: open ? 'due' : 'sent', at: created + 20 * MIN } } : {}),
      ...(i < bundles && !open ? { bundle: { bytes: 40_000, commits: 2, sha256: randomBytes(32).toString('hex'), branches: [`job/${id}`], at: created + 19 * MIN } } : {}),
      tokens: { input: 1200, output: 34_000, cacheRead: 2_000_000, cacheWrite: 80_000 }, modelUsed: 'claude-opus-5',
    }
    // A finished copy of an agent, on this computer or on a worker, spread over the records.
    if (!open && i % Math.max(1, Math.floor(JOBS / CLONES)) === 0) {
      const c = `i-${i.toString(16).padStart(8, '0')}`
      job.clone = { id: c, task: 'An example task for a copy.', session: `copy-${c}`, address: `${agent}/${c}`, thread: c, sessionId: `0000${i.toString(16).padStart(4, '0')}-2222-4222-8333-444455556666`, questions: [] }
    }
    // The long parts of a real record, in the shares they were seen in: the package's file list, a longer task, result and done call.
    if (RECORD_KB && !open) {
      const kb = (share: number, line: string) => `✓ ${line.repeat(Math.ceil((RECORD_KB * 1024 * share) / line.length))}`
      job.prompt = kb(0.16, prompt)
      job.result = kb(0.14, 'Finished a step of the example task, and all checks passed.\n')
      job.doneCall = { summary: kb(0.1, 'Finished the example task.\n'), at: created + 19 * MIN }
      const files = Array.from({ length: Math.ceil((RECORD_KB * 1024 * 0.6) / 110) }, (_, f) => ({ path: `memory/example-note-${f}.md`, part: 'memory', bytes: 1200 + f }))
      job.package = { sha256: randomBytes(32).toString('hex'), files: files.length, bytes: 900_000, manifest: { files, counts: { instructions: 1, skills: 0, memory: files.length, mcp: 0 }, mcpServers: [], warnings: [], leftOut: [], bytes: 900_000 } }
    }
    writeFileSync(join(jobs, `${id}.json`), `${JSON.stringify(job, null, 2)}\n`)
    if (events) {
      let ev = ''
      if (running && LOG_KB) ev = LOG_LINE.repeat(events)
      else for (let e = 0; e < events; e++) ev += JSON.stringify({ type: e % 5 === 0 ? 'note' : 'tool', text: `Step ${e + 1} of the example job: read a file, ran a check.` }) + '\n'
      writeFileSync(join(jobs, `${id}.events.jsonl`), ev)
    }
    if (i < bundles && !open) writeFileSync(join(jobs, `${id}.bundle`), randomBytes(BUNDLE_KB * 1000))
  }

  // Claude Code transcripts: a session per agent folder, and 188 more project folders (short runs).
  const projects = join(p.claude, 'projects')
  AGENTS.forEach((b, bi) => writeExampleSession({
    root: projects, botDir: join(p.botsDir, b), session: `0000${bi.toString(16).padStart(4, '0')}-1111-4222-8333-444455556666`, leadModel: 'claude-opus-5', now,
    agents: [{ id: `a${bi.toString(16).padStart(15, '0')}`, model: 'claude-sonnet-5', description: 'An example sub-agent', startAgo: 2 * H, runMs: 20 * MIN, turns: 6, padBytes: 20_000 }],
  }))
  for (let i = 0; i < 188; i++) writeShortRun(projects, i, now - (i + 1) * 7 * MIN)
}

/** One short `claude -p` run in its own new project folder, as a scripted session makes. */
function writeShortRun(projects: string, i: number, at: number): void {
  const folder = join(projects, escapeCwd(`/demo/runs/run-${i}`))
  mkdirSync(folder, { recursive: true })
  const session = `${randomBytes(4).toString('hex')}-0000-4000-8000-${randomBytes(6).toString('hex')}`
  let t = JSON.stringify({ type: 'user', message: { role: 'user', content: 'Answer in one line.' }, timestamp: new Date(at).toISOString(), cwd: `/demo/runs/run-${i}`, sessionId: session }) + '\n'
  t += JSON.stringify({ type: 'assistant', timestamp: new Date(at + 4000).toISOString(), message: { id: `msg_${i}`, model: 'claude-haiku-4-5', role: 'assistant', content: [{ type: 'text', text: 'One line.' }], usage: { input_tokens: 10, output_tokens: 5 } } }) + '\n'
  writeFileSync(join(folder, `${session}.jsonl`), t)
}

// ------------------------------------------------------------------ the child: the service, counted

interface RouteCost { path: string; ms: number; cpuMs: number; peakMb: number; readMb: number; reads: number; answerMb: number }
interface Window { name: string; cpuMs: number; mem: { of: string; start: number; end: number; peak: number; over: number[] }; routes?: RouteCost[]; /** --profile */ profile?: Profile; heap?: Heap; fs: Record<string, { calls: number; bytes: number }>; spawns: Record<string, number>; latency?: Record<string, number[]> }

/** Share of the processor time (percent) by function: its own, and with what it called. */
interface Profile { self: [string, number][]; total: [string, number][] }
/** The JavaScript heap in MB at the end of a window, before and after a full collection, and the commonest objects left. */
interface Heap { before: number; after: number; objects: [string, number][] }

async function cpuProfiler(): Promise<{ start: () => Promise<void>; stop: () => Promise<Profile> }> {
  const { Session } = await import('node:inspector')
  const s = new Session()
  s.connect()
  const post = (m: string) => new Promise<{ profile?: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }[]; samples?: number[] } }>((ok, no) => (s.post as (m: string, cb: (e: Error | null, r: never) => void) => void)(m, (e, r) => (e ? no(e) : ok(r))))
  await post('Profiler.enable')
  return {
    start: async () => { await post('Profiler.start') },
    stop: async () => {
      const { nodes, samples = [] } = (await post('Profiler.stop')).profile!
      const hits = new Map<number, number>()
      for (const id of samples) hits.set(id, (hits.get(id) ?? 0) + 1)
      const byId = new Map(nodes.map(n => [n.id, n]))
      const called = new Set(nodes.flatMap(n => n.children ?? []))
      const self = new Map<string, number>()
      const total = new Map<string, number>()
      const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n)
      const walk = (id: number, above: ReadonlySet<string>): number => {
        const n = byId.get(id)!
        const name = `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.replace(/.*\/(src|tools)\//, '$1/')}:${n.callFrame.lineNumber + 1}`
        let sum = hits.get(id) ?? 0
        add(self, name, sum)
        const within = new Set(above).add(name)
        for (const c of n.children ?? []) sum += walk(c, within)
        if (!above.has(name)) add(total, name, sum)
        return sum
      }
      for (const n of nodes) if (!called.has(n.id)) walk(n.id, new Set())
      const top = (m: Map<string, number>, many: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, many).map(([k, n]): [string, number] => [k, Math.round((1000 * n) / Math.max(1, samples.length)) / 10])
      return { self: top(self, 15), total: top(total, 30) }
    },
  }
}

function heapNow(): Heap {
  const mb = () => Math.round(process.memoryUsage().heapUsed / 1e6)
  const before = mb()
  Bun.gc(true)
  return { before, after: mb(), objects: Object.entries(heapStats().objectTypeCounts).sort((a, b) => b[1] - a[1]).slice(0, 8) }
}

/** This process's memory in MB now, and its highest since `reset`. */
interface Memory { of: string; now: () => number; peak: () => number; reset: () => void }
async function memory(): Promise<Memory> {
  if (process.platform === 'darwin') {
    const { dlopen, ptr } = await import('bun:ffi')
    const lib = dlopen('/usr/lib/libproc.dylib', { proc_pid_rusage: { args: ['i32', 'i32', 'ptr'], returns: 'i32' }, proc_reset_footprint_interval: { args: ['i32'], returns: 'i32' } })
    // struct rusage_info_v4 as 64-bit words: ri_phys_footprint is the 10th, ri_interval_max_phys_footprint the 36th.
    const info = new BigUint64Array(64)
    const word = (n: number) => { if (lib.symbols.proc_pid_rusage(process.pid, 4, ptr(info)) !== 0) throw new Error('daemon-busy: the footprint cannot be read'); return Number(info[n]!) / 1e6 }
    return { of: 'footprint', now: () => word(9), peak: () => word(35), reset: () => { lib.symbols.proc_reset_footprint_interval(process.pid) } }
  }
  // Linux: the program's own pages, in memory or swapped out (what `footprint` counts), not the files it has mapped.
  let high = 0
  const own = () => [...readFileSync('/proc/self/status', 'utf8').matchAll(/^(?:RssAnon|VmSwap):\s+(\d+) kB/gm)].reduce((t, m) => t + Number(m[1]) * 1024, 0)
  const now = () => { const mb = (process.platform === 'linux' ? own() : process.memoryUsage.rss()) / 1e6; high = Math.max(high, mb); return mb }
  return { of: process.platform === 'linux' ? 'own memory' : 'resident memory', now, peak: () => { now(); return high }, reset: () => { high = 0; now() } }
}

async function child(root: string): Promise<void> {
  const p = stagePaths(root)
  const io = (globalThis as unknown as { __countIo: { ioSnapshot: () => { fs: Window['fs']; spawns: Window['spawns'] }; ioReset: () => void } }).__countIo
  // Nothing listens: the dashboard's handler is kept and called directly.
  type Fetch = (req: Request, s: unknown) => Promise<Response | undefined> | Response | undefined
  let handler: Fetch | null = null
  ;(Bun as unknown as Record<string, unknown>).serve = (o: { fetch: Fetch }) => {
    handler ??= o.fetch
    return { port: 4300, stop() {}, requestIP: () => ({ address: '127.0.0.1', port: 50000 }), timeout() {}, upgrade: () => false }
  }
  const fake = { port: 4300, requestIP: () => ({ address: '127.0.0.1', port: 50000 }), timeout() {}, upgrade: () => false }
  const { startDaemon } = await import('../../src/commands/daemon.ts')
  const { hasSession } = await import('../../src/lib/system/tmux.ts')
  const { memoryInboxCheck } = await import('../../src/brain-care/inbox-check.ts')
  const { skillUsageCheck } = await import('../../src/skills/usage-check.ts')
  const voice = { config: {}, pending: 0, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }), transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), close: async () => {} }
  const jobs = localJobs({ botsDir: p.botsDir, seeyouraiHome: p.home, loopMs: 15_000 })
  const server = await startDaemon({
    jobs,
    port: 4300, hostname: '127.0.0.1', botsDir: p.botsDir, seeyouraiHome: p.home, hasSession, version: 'example', startedOn: null,
    tlsAutoRenew: false, appApiPort: null, workerPort: null, voice, verifyHost: async () => null, loopbackRisks: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    remotePeers: async () => [], remoteFetch: async () => new Response('', { status: 404 }),
    memoryInboxCheck: () => memoryInboxCheck({ home: p.home, botsDir: p.botsDir }),
    skillUsageCheck: () => skillUsageCheck({ home: p.home, botsDir: p.botsDir }),
    // DAEMON_BUSY_OFF=a,b: leave parts out, to find which one is busy (boardWatch, instances, telegram, sweep, autoUpdate, push).
    ...Object.fromEntries((process.env.DAEMON_BUSY_OFF ?? '').split(',').filter(Boolean).map(k => [({ boardWatch: ['boardWatch', false], instances: ['instanceTickMs', 0], telegram: ['telegramSleepWatchMs', 0], sweep: ['jobSweepMs', 3_600_000], autoUpdate: ['workerAutoUpdateMs', 0], sockets: ['socketSweepMs', 3_600_000] } as Record<string, [string, unknown]>)[k]?.[0] ?? k, ({ boardWatch: false, instances: 0, telegram: 0, sweep: 3_600_000, autoUpdate: 0, sockets: 3_600_000 } as Record<string, unknown>)[k]])),
  } as unknown as Parameters<typeof startDaemon>[0])
  const mem = await memory()
  let answered = 0
  const get = async (path: string): Promise<number> => {
    const t = performance.now()
    const res = await handler!(new Request(`http://127.0.0.1:4300${path}`), fake)
    answered = (await res?.arrayBuffer())?.byteLength ?? 0
    if (!res || res.status >= 400) process.stderr.write(`daemon-busy: ${path} answered ${res?.status}\n`)
    return performance.now() - t
  }
  const out: Window[] = []
  const profiler = PROFILE ? await cpuProfiler() : null
  const window = async (key: string, name: string, body: (lat: Record<string, number[]>) => Promise<void | RouteCost[]>) => {
    if (ONLY && !ONLY.includes(key)) return
    const lat: Record<string, number[]> = {}
    io.ioReset()
    mem.reset()
    const start = mem.now()
    const over: number[] = []
    const looking = setInterval(() => over.push(Math.round(mem.now())), 500)
    await profiler?.start()
    const c0 = process.cpuUsage()
    const routes = await body(lat)
    const c1 = process.cpuUsage(c0)
    clearInterval(looking)
    const profile = await profiler?.stop()
    const heap = profile || JSON_OUT ? heapNow() : undefined
    out.push({ name, cpuMs: Math.round((c1.user + c1.system) / 1000), mem: { of: mem.of, start: Math.round(start), end: Math.round(mem.now()), peak: Math.round(mem.peak()), over }, ...(routes ? { routes } : {}), ...(profile ? { profile } : {}), ...(heap ? { heap } : {}), ...io.ioSnapshot(), latency: lat })
  }
  const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
  const ms = seconds * 1000
  // Settle the start (first looks at every board, the first sweeps).
  await sleep(5000)

  await window('idle', 'idle', () => sleep(ms))
  // As on a busy day: every worker holds a request for its next job, and each running job reports an event every 5 s.
  await window('workers', 'workers at work', async lat => {
    const until = Date.now() + ms
    const running = (await jobs.list()).filter(j => j.status === 'running')
    const asking = WORKERS.map(async w => { while (Date.now() < until) await jobs.claimNext(w, Math.min(25_000, until - Date.now()), 1) })
    const reporting = running.map(async (j, n) => {
      await sleep((5000 * n) / running.length)
      for (let seq = j.seq + 1; Date.now() < until; seq++) {
        const t = performance.now()
        const r = await jobs.report(j.id, j.worker, JOB_KEY, seq, [{ type: 'progress', text: `Example step ${seq}.` }])
        if (!r.ok) process.stderr.write(`daemon-busy: a report was refused: ${r.error}\n`)
        ;(lat['a job reports'] ??= []).push(performance.now() - t)
        await sleep(5000)
      }
    })
    await Promise.all([...asking, ...reporting])
  })

  const polls: [string, number][] = [
    ['/api/bots', 15_000], [`/api/bot-states?bots=${AGENTS.join(',')}`, 15_000], ['/api/peers', 30_000], ['/api/board/work', 30_000],
    ['/api/board/waiting', 30_000], ['/api/instances', 5_000], ['/api/fleet', 60_000], ['/api/jobs?live=1', 15_000], ['/api/brain-changes/feed', 20_000],
  ]
  /** A page: each of its polls at once, then at its own pace. */
  const page = async (asks: [string, number][], lat: Record<string, number[]>) => {
    const going = new Set<Promise<void>>()
    const timers = asks.map(([path, every]) => {
      // As the page does (ui/poll.ts): not asked again while the last one is unanswered.
      let busy = false
      const go = () => { if (busy) return; busy = true; const p = get(path).then(t => { (lat[path.replace(/bots=.*/, '')] ??= []).push(t) }).finally(() => { busy = false; going.delete(p) }); going.add(p) }
      go()
      return setInterval(go, every)
    })
    await sleep(ms)
    for (const t of timers) clearInterval(t)
    await Promise.all(going)
  }
  await window('dashboard', 'dashboard open', lat => page(polls, lat))
  const USAGE = [...['label', 'agent', 'where', 'session', 'kind'].map(by => `/api/board/usage?by=${by}`), '/api/jobs/usage', '/api/usage', '/api/plan-meter']
  await window('usage', 'Usage page open', lat => page([...polls, ...USAGE.map((u): [string, number] => [u, 60_000])], lat))

  // Each route alone, twice: the second time is what a page that is open pays again and again.
  await window('routes', 'one call at a time, the second of each', async () => {
    const costs: RouteCost[] = []
    for (const path of [...polls.map(([u]) => u), ...USAGE, '/api/workers', '/api/local-jobs', '/api/jobs/overview?since=0', '/api/jobs?limit=0', '/api/jobs?limit=20', '/api/jobs'].filter(u => u.includes(ROUTE))) {
      await get(path)
      Bun.gc(true)
      await sleep(300)
      const read = () => Object.entries(io.ioSnapshot().fs).filter(([k]) => OPEN.test(k)).reduce((t, [, c]) => ({ bytes: t.bytes + c.bytes, calls: t.calls + c.calls }), { bytes: 0, calls: 0 })
      const before = read()
      mem.reset()
      const from = mem.now()
      const c0 = process.cpuUsage()
      const took = await get(path)
      const c = process.cpuUsage(c0)
      const after = read()
      costs.push({ path: path.replace(/bots=.*/, 'bots=…'), ms: took, cpuMs: (c.user + c.system) / 1000, peakMb: mem.peak() - from, readMb: (after.bytes - before.bytes) / 1e6, reads: after.calls - before.calls, answerMb: answered / 1e6 })
    }
    return costs
  })

  await window('list', 'job list x10', async lat => {
    for (let i = 0; i < 10; i++) (lat[JOB_LIST] ??= []).push(await get(JOB_LIST))
  })

  await window('transcripts', 'new transcripts', async () => {
    const projects = join(p.claude, 'projects')
    const t = setInterval(() => writeShortRun(projects, 1000 + Math.floor(Math.random() * 1e6), Date.now()), 1200)
    await sleep(ms)
    clearInterval(t)
  })

  server.stop()
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}

// ------------------------------------------------------------------ the table

const OPEN = /readFile|^fsp?\.open|createReadStream|Bun\.file/
const DIR = /readdir|opendir/
const STAT = /stat|exists|access|realpath/

function table(w: Window): string {
  const byFile = new Map<string, { open: number; dir: number; stat: number; other: number; bytes: number; spawns: number }>()
  const row = (f: string) => { let r = byFile.get(f); if (!r) byFile.set(f, r = { open: 0, dir: 0, stat: 0, other: 0, bytes: 0, spawns: 0 }); return r }
  for (const [k, c] of Object.entries(w.fs)) {
    const [file, fn] = k.split('\t') as [string, string]
    const r = row(file)
    if (OPEN.test(fn)) r.open += c.calls; else if (DIR.test(fn)) r.dir += c.calls; else if (STAT.test(fn)) r.stat += c.calls; else r.other += c.calls
    r.bytes += c.bytes
  }
  const spawnWhat = new Map<string, number>()
  for (const [k, n] of Object.entries(w.spawns)) {
    const [file, cmd] = k.split('\t') as [string, string]
    row(file).spawns += n
    spawnWhat.set(cmd, (spawnWhat.get(cmd) ?? 0) + n)
  }
  const rows = [...byFile.entries()].sort((a, b) => (b[1].open + b[1].dir + b[1].stat + b[1].spawns * 50) - (a[1].open + a[1].dir + a[1].stat + a[1].spawns * 50))
  const total = rows.reduce((t, [, r]) => ({ open: t.open + r.open, dir: t.dir + r.dir, stat: t.stat + r.stat, other: t.other + r.other, bytes: t.bytes + r.bytes, spawns: t.spawns + r.spawns }), { open: 0, dir: 0, stat: 0, other: 0, bytes: 0, spawns: 0 })
  const mb = (b: number) => (b / 1e6).toFixed(1)
  const lines = [`### ${w.name} (${seconds}s window unless a count; CPU ${(w.cpuMs / 1000).toFixed(1)} s, ${w.mem.of} ${w.mem.start} MB at the start, ${w.mem.end} at the end, peak ${w.mem.peak})`, '', `over time, each second: ${w.mem.over.filter((_, i) => i % 2 === 1).join(' ')}`, '', '| cause (src/…) | file reads | dir lists | stats | MB read | spawns |', '|---|---:|---:|---:|---:|---:|']
  for (const [f, r] of rows.slice(0, 10)) lines.push(`| ${f} | ${r.open} | ${r.dir} | ${r.stat} | ${mb(r.bytes)} | ${r.spawns} |`)
  lines.push(`| **all** | **${total.open}** | **${total.dir}** | **${total.stat}** | **${mb(total.bytes)}** | **${total.spawns}** |`)
  if (spawnWhat.size) lines.push('', `spawned: ${[...spawnWhat.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ')}`)
  for (const [path, ts] of Object.entries(w.latency ?? {})) {
    const s = [...ts].sort((a, b) => a - b)
    lines.push(`${lines.at(-1)?.startsWith('latency') ? '' : '\n'}latency ${path}: ${s.length} calls, median ${Math.round(s[Math.floor(s.length / 2)]!)} ms, max ${Math.round(s.at(-1)!)} ms`)
  }
  if (w.profile) {
    const list = (title: string, rows: [string, number][]) => lines.push('', `${title}:`, ...rows.map(([k, n]) => `  ${String(n).padStart(6)}  ${k}`))
    list('processor time by function, % of the samples', w.profile.self)
    list('the same with what each called', w.profile.total)
    if (w.heap) list(`heap ${w.heap.before} MB, ${w.heap.after} after a collection; objects left`, w.heap.objects)
  }
  if (w.routes) {
    lines.push('', '| one call | ms | CPU ms | peak over the start, MB | file reads | MB read | MB answered |', '|---|---:|---:|---:|---:|---:|---:|')
    for (const c of w.routes) lines.push(`| ${c.path} | ${Math.round(c.ms)} | ${Math.round(c.cpuMs)} | ${Math.round(c.peakMb)} | ${c.reads} | ${c.readMb.toFixed(1)} | ${c.answerMb.toFixed(2)} |`)
  }
  return lines.join('\n')
}

if (args[0] === '--child') {
  await child(args[1]!)
} else {
  const root = mkdtempSync(join(tmpdir(), 'sya-busy-'))
  const p = stagePaths(root)
  const now = Date.now()
  process.stderr.write(`daemon-busy: writing the made-up machine in ${root}\n`)
  writeMachine(p, now, await digest(JOB_KEY))
  mkdirSync(join(root, 'tmux'), { recursive: true })
  const proc = Bun.spawn([process.execPath, '--preload', join(import.meta.dir, 'count-io.ts'), import.meta.path, '--child', root, ...args], {
    env: stageEnv(p, { SEEYOURAI_NO_HISTORY_INDEX: '1', ...(process.env.COUNT_IO_WHY ? { COUNT_IO_WHY: process.env.COUNT_IO_WHY } : {}), ...(process.env.DAEMON_BUSY_OFF ? { DAEMON_BUSY_OFF: process.env.DAEMON_BUSY_OFF } : {}) }), stdout: 'pipe', stderr: 'pipe', cwd: dirname(dirname(import.meta.dir)),
  })
  const errs: string[] = []
  void (async () => { for await (const c of proc.stderr) errs.push(new TextDecoder().decode(c)) })()
  const text = await new Response(proc.stdout).text()
  await proc.exited
  const last = text.trim().split('\n').at(-1) ?? ''
  if (!last.startsWith('[')) { process.stderr.write(errs.join('').slice(-4000)); process.exit(1) }
  writeFileSync(join(root, 'service.log'), errs.join(''))
  if (JSON_OUT) process.stdout.write(`${last}\n`)
  else for (const w of JSON.parse(last) as Window[]) process.stdout.write(`${table(w)}\n\n`)
  if (args.includes('--keep')) process.stderr.write(`daemon-busy: kept ${root} (service log in service.log)\n`)
  else rmSync(root, { recursive: true, force: true })
}
