// `seeyourai worker <verb>` (docs/WORKERS.md). Two sides:
//
//   on the primary, by the owner:  invite [<name>] [--address <host>] | list | slots <name> [N] | auto-route <name>|--this-computer [yes|no] | trust <name>|--this-computer | untrust <name>|--this-computer | trusted | approve <name> | revoke <name> | info <name> | inspect <name> | update <name> | restart <name> | agent <name> stop|start <agent>
//   on the worker computer:        join [<primary> <code> | '<link>'] | status | start | stop | terminal on|off|status | run | leave
//
// Management uses a signed-in dashboard session obtained at the local terminal.

import { githubToken } from '../lib/core/github.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { addCloudRoutine, changeCloudAccount, CLOUD_REFUSAL, CLOUD_UNREADABLE, CLOUD_UNREADABLE_HELP, clearWarnings, cloudCreditWords, type CloudAccountRow, cloudJobsWords, cloudRows, CLOUD_LIMIT_MAX, cloudWorkerName, loadCloudAccounts, removeCloudAccount, toClearWords, unusableWords } from './cloud/index.ts'
import { plain } from '../lib/core/plain.ts'
import { allJobsReader } from './clone-jobs.ts'
import type { WorkerServiceStatus } from './job-route-kit.ts'
import { joinPrimary, joinPrimaryWithCode, leavePrimary } from './worker-join.ts'
import { isWorkerPaused, setWorkerPaused } from './worker-kit.ts'
import { createMainDashboard, WORKER_WORDS } from './main-dashboard.ts'
import { hasLegacyPrimary, LEGACY_PRIMARY_NOTE, loadPrimary } from './worker-primary.ts'
import { authDir, busyDaemon, type DaemonOwner, daemonOwner, loadAuth, SESSION_COOKIE, type Tailnet } from '../access/index.ts'
import { autoUpdateWords, readAutoUpdateState, setWorkerAutoUpdate, workerAutoUpdateOn } from './worker-auto-update.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { howToInstall, installNote } from '../lib/system/tool-dirs.ts'
import { COMMAND_TIMEOUT_MS, commandErrorWords, isCommandFinal, type WorkerCommand, type WorkerCommandSpec, type WorkerInfo } from './worker-commands.ts'
import { inspectLines, parseWorkerInspect } from './worker-inspect.ts'
import { inviteWorker, INVITE_MINUTES, probedEndpoint, workerEndpoint } from './worker-invite.ts'
import { probeCert, workerPortFromEnv } from './worker-trust.ts'
import { planMeterAt } from '../plan/index.ts'
import {
  countLegacyWorkers, LEGACY_WORKERS_NOTE, loadWorkers, capacityWords, MAX_WORKER_SLOTS, revokeWorker, setWorkerCapacity, setWorkerTakesJobs, WORKER_NAME_RE, workerCapacity,
  type WorkerCapacity,
} from './worker-tokens.ts'
import { LOCAL_WORKER, MAX_LOCAL_AT_ONCE, MAX_SHARE_PCT, MIN_SHARE_PCT, loadLocalJobs } from './local-jobs.ts'
import { CLOUD_PREFIX, JOBS_OFF_CLONES_WORDS, localShareWords, offWords } from '../lib/core/local-worker.ts'
import { runningOn } from './switched-off.ts'
import { forgetWorkerSteward } from './steward-hub.ts'
import { forgetBusyHistory } from './busy-history.ts'
import { forgetTrustedComputer, normalizeComputerName, trustedComputersNow } from './trusted-computers.ts'
import { cliOwnerRefusal, thisBot } from '../agents/index.ts'
import { client } from './job-client.ts'
import { inAgentSession } from '../lib/core/agent-session.ts'
import { CLAUDE_USAGE, runClaudeAccounts } from './worker-claude-cli.ts'
import { unreachableWords } from './lost-words.ts'
import { ago, workerLines } from './worker-list.ts'
import { suggestWorkerNames } from './worker-name.ts'
import { approveWorker, loadApprovals, openRequests, otherAccountWords, revokeApproval } from './worker-approvals.ts'
import { runSandboxCli } from './worker-sandbox-cli.ts'
import { sandboxStateLine, UNINSTALL_COMMAND, SANDBOX_PROFILE, type SandboxState } from './job-sandbox-apparmor.ts'
import { setTerminalSwitch, terminalSwitch } from './terminal-switch.ts'
import { existsSync } from 'node:fs'
import { heldInUse, noNewJobWords } from './in-use.ts'
import { lastInputAgo } from './person-here.ts'
import { runWorker } from './worker-agent.ts'
import type { RunDeps } from './worker-types'
import { aboutOfJob } from '../harness/which.ts'

export interface WorkerServiceBridge {
  start: () => Promise<{ ok: true } | { ok: false; error: string }>
  stop: () => Promise<void>
  status: () => Promise<WorkerServiceStatus | null>
}

export interface WorkerCliDeps {
  home: string
  port?: number
  tailnet: Tailnet
  write: (s: string) => void
  now?: () => number
  /** For `run`: everything else it needs (claude, environment, bots' folders…). */
  run?: Omit<RunDeps, 'home' | 'tailnet'>
  /** Background daemon worker service bridge (join, start, stop, status, leave). */
  service?: WorkerServiceBridge
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  env?: NodeJS.ProcessEnv
  terminal?: { isTTY: boolean; ask: (question: string) => Promise<string> }
  /** The job sandbox state on this computer (join and start say what to do about it). Not asked when not given. */
  sandboxState?: () => Promise<SandboxState>
  /** `sandbox install|uninstall`: for tests (a fake root script runner and detection). */
  sandbox?: Partial<Omit<Parameters<typeof runSandboxCli>[1], 'write' | 'isTTY'>>
  /** `cloud add`: the GitHub token the repo is asked about with (default: the owner's own, lib/core/github.ts). */
  githubToken?: () => Promise<string | null>
  /** Owner check for creating an invite. */
  /** `action` is the sheet's phrase: it names the worker. */
  ownerCheck?: (action: string) => Promise<string | null>
  /** Join: the wait between asking a primary on another person's account again while its owner has not approved (tests: none). */
  joinPause?: (ms: number) => Promise<void>
  /** Join: this computer's user, as the question names it (default: the user running this). */
  localUser?: string
  /** Join: is this program installed (PATH and the usual tool folders)? Not asked when not given. */
  has?: (cmd: string) => boolean
  /** The primary's worker port, for the join link (default SEEYOURAI_WORKER_PORT, else 4303). */
  workerPort?: number
  /** Join: check the primary's certificate against the pin (tests: a fake network). */
  probe?: Parameters<typeof joinPrimary>[1]['probe']
  /** Join by code: read the primary's certificate before trusting it (tests: a fake network). */
  peek?: Parameters<typeof joinPrimaryWithCode>[1]['peek']
}

const USAGE = "usage: seeyourai worker local [status|on|off] | auto-update [status|on|off] | invite <name> [--address <host>] | list | slots <computer> [0-10 | auto] | trust <name>|--this-computer | untrust <name>|--this-computer | trusted | revoke <name> | info <name> | inspect <name> | update <name> | restart <name> | agent <name> stop|start <agent> | join [<primary> <code> | '<link>'] | status | start | stop | terminal on|off|status | run | leave | sandbox install|uninstall | cloud list|add|remove\n"

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

type OwnerCall = (path: string, data?: object, timeout?: number) => Promise<Response>

/** Asks for the PIN again and signs in anew: the owner's own hand counts for a few minutes only (access FRESH_PROOF_MS). */
type OwnerRenew = () => Promise<{ ok: true } | { ok: false; error: string }>

/** Sign in to this computer's own dashboard at the terminal (PIN, password or recovery code), run `act` with a caller for it, and sign out. */
export async function asOwner<T>(
  d: WorkerCliDeps, aDir: string, what: string, act: (call: OwnerCall, renew: OwnerRenew) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const refused = cliOwnerRefusal(d.env ?? process.env, d.terminal?.isTTY === true, what)
  if (refused) return { ok: false, error: refused }
  const port = d.port ?? 4300
  const own = await (d.owner ?? daemonOwner)(port, d.home)
  if (own === 'none') return { ok: false, error: `the dashboard service is not running on port ${port} (run: seeyourai daemon start)` }
  if (own === 'busy') return { ok: false, error: busyDaemon(port) }
  if (own === 'other') return { ok: false, error: `the dashboard on port ${port} belongs to another harness home` }
  const auth = await loadAuth(aDir)
  if (!auth.pinHash && !auth.passwordHash && !auth.recoveryHash) {
    return { ok: false, error: 'this needs a dashboard PIN, password or recovery code. You can also do it in the signed-in dashboard.' }
  }
  const base = `http://127.0.0.1:${port}`
  let cookie: string | undefined
  const send = (cookie: string | undefined, path: string, data?: object, timeout = 10_000) => (d.fetch ?? fetch)(base + path, {
    redirect: 'error', signal: AbortSignal.timeout(timeout),
    ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }),
    headers: { ...(cookie ? { cookie } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
  })
  const call: OwnerCall = (path, data, timeout) => send(cookie, path, data, timeout)
  const signOut = async () => { if (cookie) await call('/auth/logout', {}).catch(() => {}) }
  const signIn = async (question: string): ReturnType<OwnerRenew> => {
    const secret = (await d.terminal!.ask(question)).trim()
    if (!secret) return { ok: false, error: 'sign-in cancelled' }
    const usePin = auth.pinHash && /^\d{6,}$/.test(secret)
    let login = usePin ? await send(undefined, '/auth/pin', { pin: secret }) : null
    if (!login?.ok && (auth.passwordHash || auth.recoveryHash)) login = await send(undefined, '/auth/password', { password: secret, recovery: secret })
    const got = login?.headers.get('set-cookie')?.split(';')[0]
    if (!login?.ok || !got?.startsWith(`${SESSION_COOKIE}=`)) return { ok: false, error: 'dashboard sign-in was refused' }
    await signOut()
    cookie = got
    return { ok: true }
  }
  try {
    const first = await signIn('Your dashboard PIN, password or recovery code: ')
    if (!first.ok) return first
    return { ok: true, value: await act(call, () => signIn('Your dashboard sign-in has run out. Your PIN, password or recovery code again: ')) }
  } catch {
    return { ok: false, error: 'could not reach the local dashboard' }
  } finally {
    await signOut()
  }
}

async function runPrimaryCommand(
  d: WorkerCliDeps, aDir: string, now: () => number, worker: string, spec: WorkerCommandSpec,
): Promise<{ ok: true; command: WorkerCommand } | { ok: false; error: string }> {
  const r = await asOwner<{ ok: true; command: WorkerCommand } | { ok: false; error: string }>(d, aDir, 'manage workers', async call => {
    const path = `/api/workers/${encodeURIComponent(worker)}`
    const reply = await call(`${path}/${spec.kind}`, spec, spec.kind === 'info' || spec.kind === 'inspect' ? 20_000 : 10_000)
    const queued = await reply.json().catch(() => null) as { command?: WorkerCommand; error?: string; connected?: boolean } | null
    if (!reply.ok || !queued?.command) return { ok: false, error: queued?.error ?? 'could not queue worker command' }
    const deadline = now() + COMMAND_TIMEOUT_MS
    let command = queued.command
    let warned = false
    const reportAudit = () => {
      if (warned || !command.auditWriteFailed) return
      warned = true
      d.write('Warning: worker command audit write failed.\n')
    }
    reportAudit()
    let saidWaiting = false
    const sayWaiting = (connected: boolean | undefined) => {
      if (saidWaiting || command.status !== 'queued' || connected !== false) return
      saidWaiting = true
      d.write(`Waiting for ${worker} to connect (it runs when it does, or fails after ${COMMAND_TIMEOUT_MS / 60_000} minutes)…\n`)
    }
    sayWaiting(queued.connected)
    while (!isCommandFinal(command.status)) {
      if (now() >= deadline + 60_000) return { ok: false, error: `timed out waiting for worker '${worker}'` }
      const polled = await call(`${path}/commands/${command.id}?wait=5`)
      const result = await polled.json().catch(() => null) as { command?: WorkerCommand; error?: string; connected?: boolean } | null
      if (!polled.ok || !result?.command) return { ok: false, error: result?.error ?? 'could not read worker command' }
      command = result.command
      reportAudit()
      sayWaiting(result.connected)
    }
    return { ok: true, command }
  })
  return r.ok ? r.value : r
}

/** "2 of up to 10 running" for a worker that takes several jobs at once; null for one that takes one (its line names the job). */
export const slotsWords = (busy: number, c: WorkerCapacity): string | null => c.auto || c.cap > 1 ? `${busy} of ${c.auto ? 'up to ' : ''}${c.cap} running` : null

const CLOUD_USAGE = "usage: seeyourai worker cloud list | add <account> --repo <url> --address <routine URL> [--label <email>] [--model <name>] [--main-not-protected] | remove <account>\n"

/** The Claude cloud accounts as computers, what the Computers page shows of them; [] when there is none. An agent is told how many repos and sessions, not which. */
async function cloudLines(d: WorkerCliDeps): Promise<string[]> {
  const owner = !inAgentSession(d.env ?? process.env)
  const list = await cloudRows({ home: d.home, authFolder: authDir(d.home) }, await allJobsReader(d.home)(), owner)
  if (list.cloudUnreadable) return [`${CLOUD_UNREADABLE}.`, `  ${CLOUD_UNREADABLE_HELP}`]
  const rows = list.cloud ?? []
  const line = (a: CloudAccountRow) => [
    `  ${a.name}  ${a.label}  ${cloudJobsWords(a)}${a.running ? '' : ` · at most ${a.maxAtOnce} at once`}${a.toClearCount ? ` · ${toClearWords(a.toClearCount)}` : ''}${a.repos ? '' : `  · ${a.repoCount} ${a.repoCount === 1 ? 'repo' : 'repos'}`}`,
    ...(a.credit ? [`    ${cloudCreditWords(a.credit, Date.now())}`] : []),
    ...(a.repos ?? []).map(r => `    ${r.repo}${r.model ? `  · ${r.model}` : ''}${r.on ? '' : '  · switched off: no new jobs'}${r.mainNotProtected ? '  · default branch NOT protected (accepted by the owner)' : ''}`),
    ...(a.unusableRepos ?? []).map(r => `    ${r}  · cannot be used`),
    ...(a.toClear ?? []).flatMap(s => [`    to clear: ${s.title}  ${s.url}`, ...clearWarnings(s).map(w => `      ${w}`), ...(s.notBack ? [`      The branch: ${s.notBack.branch} of ${s.notBack.repo}`] : [])]),
  ]
  const lines = rows.length ? ['Claude cloud accounts (only a job that names one goes there):', ...rows.flatMap(line),
    ...(rows.some(a => a.toClear?.length) ? ['  Sessions to clear: archive each on claude.ai, then take it off the list on the account\'s page, under Computers.'] : [])] : []
  // Titles and labels are others' words: none of their control characters reaches the terminal.
  return [...lines, ...(list.cloudUnusable ? [unusableWords(list.cloudUnusable)] : [])].map(plain)
}

const SLOTS_USAGE = `usage: seeyourai worker slots <worker> [N | 0 | auto] [--cap 1-${MAX_WORKER_SLOTS}] [--memory PCT] [--cpu PCT] [--disk GB] [--in-use 1-${MAX_WORKER_SLOTS} | off]\n` +
  `       seeyourai worker slots this-computer [0-${MAX_LOCAL_AT_ONCE} | auto]   |   seeyourai worker slots ${CLOUD_PREFIX}<account> [0-${CLOUD_LIMIT_MAX} | auto]\n` +
  '       0 switches it off for jobs; a number or auto switches it on again.\n' +
  '       An agent, when its owner asked: the number at once and --in-use, with --said "<their exact words>".\n'

const ASK_USAGE = 'If your owner asked you to, say their words: seeyourai worker slots <computer> [N | auto] [--cap N] [--in-use N | off] --said "<their exact words>"'

/** An agent's `slots … --said`: reads the words off the command and lets this computer's daemon decide (slots-ask.ts). */
async function askSlots(rest: string[], d: WorkerCliDeps): Promise<number> {
  const bad = () => { d.write(`seeyourai: ${ASK_USAGE}\n`); return 1 }
  const body: Record<string, unknown> = {}
  let name: string | undefined
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]!, next = rest[i + 1]
    if (t === '--said' && next !== undefined) body.said = rest[++i]
    else if (t === '--cap' && /^\d{1,3}$/.test(next ?? '')) body.cap = Number(rest[++i])
    else if (t === '--in-use' && /^(off|\d{1,3})$/.test(next ?? '')) body.inUseCap = rest[++i] === 'off' ? 0 : Number(rest[i])
    else if (t === 'auto' && name !== undefined) body.auto = true
    else if (/^\d{1,3}$/.test(t) && name !== undefined && body.slots === undefined) body.slots = Number(t)
    else if (t === '--this-computer' && name === undefined) name = LOCAL_WORKER
    else if (!t.startsWith('-') && name === undefined) name = t.trim().toLowerCase()
    else return bad()
  }
  if (!name || body.said === undefined) return bad()
  const env = d.env ?? process.env
  try {
    const agent = env.BOT_NAME ?? (await thisBot(undefined, { home: d.home, env, cwd: process.cwd() })).name
    const api = await client({ home: d.home, port: d.port ?? 4300, env, cwd: process.cwd(), write: d.write, ...(d.fetch ? { fetch: d.fetch } : {}), ...(d.owner ? { owner: d.owner } : {}) })
    const r = await api('POST', `/api/workers/${encodeURIComponent(name)}/slots-ask`, { agent, ...body }) as { changed?: boolean; text?: string }
    d.write(r.changed ? `Done: ${r.text}. Your owner sees it in Activity, with Undo.\n` : `${r.text}\n`)
    return 0
  } catch (e) {
    d.write(`seeyourai: ${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
}

/** How many jobs still run on a computer that was switched off. */
const stillRunning = async (d: WorkerCliDeps, computer: string): Promise<number> => runningOn(await allJobsReader(d.home)(), computer)

/** `slots this-computer` and `slots cloud.<account>`: 0 is off, a number or auto is on. No value: show it. */
async function runOwnSlots(name: string, rest: string[], d: WorkerCliDeps): Promise<number> {
  const local = name === LOCAL_WORKER
  const max = local ? MAX_LOCAL_AT_ONCE : CLOUD_LIMIT_MAX
  const say = rest[0]?.toLowerCase()
  const n = say !== undefined && /^\d{1,3}$/.test(say) ? Number(say) : null
  if (rest.length > 1 || (say !== undefined && say !== 'auto' && (n === null || n > max))) { d.write(SLOTS_USAGE); return 1 }
  const aDir = authDir(d.home)
  if (local) {
    if (say === undefined) {
      const c = await loadLocalJobs(d.home)
      d.write(c.off ? `This computer: ${offWords(await stillRunning(d, name), true)}. Turn it on: seeyourai worker slots this-computer auto\n`
        : c.enabled ? `This computer takes jobs: ${localShareWords(c)}.\n` : `This computer: ${JOBS_OFF_CLONES_WORDS}.\n`)
      return 0
    }
    const r = await asOwner(d, aDir, 'change jobs on this computer', async call => {
      const reply = await call('/api/local-jobs', n === 0 ? { enabled: false } : { enabled: true, ...(n ? { maxAtOnce: n } : {}) })
      const b = await reply.json().catch(() => null) as { enabled?: boolean; maxAtOnce?: number; stillRunning?: number | unknown[]; error?: string } | null
      return reply.ok && b ? { ok: true as const } : { ok: false as const, error: b?.error ?? `the dashboard answered ${reply.status}` }
    })
    const res = r.ok ? r.value : r
    if (!res.ok) { d.write(`seeyourai: ${res.error}\n`); return 1 }
    d.write(n === 0 ? `This computer: ${offWords(await stillRunning(d, name), true)}.\n` : `This computer takes jobs${n ? `: at most ${n} at once` : ''}.\n`)
    return 0
  }
  const account = name.slice(CLOUD_PREFIX.length)
  const found = (await loadCloudAccounts(aDir))?.find(a => a.name === account)
  if (!found) { d.write(await loadCloudAccounts(aDir) === null ? `seeyourai: ${CLOUD_REFUSAL}\n` : `seeyourai: no Claude cloud account called '${account}' (seeyourai worker cloud list)\n`); return 1 }
  if (say === undefined) {
    d.write(found.off ? `${name}: ${offWords(await stillRunning(d, name))}. It keeps at most ${found.maxAtOnce} at once. Turn it on: seeyourai worker slots ${name} auto\n` : `${name} takes jobs: at most ${found.maxAtOnce} at once.\n`)
    return 0
  }
  const why = d.ownerCheck ? await d.ownerCheck(`change how many jobs ${name.slice(0, 60)} runs at once`) : 'the owner must run this at a terminal'
  if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
  // The number first: an account that is off does not start anything between the two writes.
  let changed = n ? await changeCloudAccount(aDir, account, { maxAtOnce: n }) : null
  if (!changed || changed.ok) changed = await changeCloudAccount(aDir, account, n === 0 ? { maxAtOnce: 0 } : { takesJobs: true })
  if (!changed.ok) { d.write(`seeyourai: ${changed.error}\n`); return 1 }
  d.write(n === 0 ? `${name}: ${offWords(await stillRunning(d, name))}.\n` : `${name} takes jobs: at most ${changed.account.maxAtOnce} at once.\n`)
  return 0
}

/** `worker cloud`: the owner's accounts. Adding and removing are the owner's, at a terminal; the token is asked for, never an argument. */
async function runCloudCli(args: string[], d: WorkerCliDeps): Promise<number> {
  const [sub, ...rest] = args
  const aDir = authDir(d.home)
  const env = d.env ?? process.env
  if (sub === undefined || sub === 'list') {
    const lines = await cloudLines(d)
    d.write(lines.length ? `${lines.join('\n')}\n` : 'No Claude cloud accounts. See docs/WORKERS.md, "Claude cloud".\n')
    return 0
  }
  const flags: Record<string, string> = {}
  let name: string | undefined
  let mainNotProtected = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]!
    if (t === '--main-not-protected') mainNotProtected = true
    else if ((t === '--repo' || t === '--address' || t === '--label' || t === '--model') && rest[i + 1] !== undefined) flags[t.slice(2)] = rest[++i]!
    else if (!t.startsWith('-') && name === undefined) name = t
    else { d.write(CLOUD_USAGE); return 1 }
  }
  const adding = sub === 'add' && !!name && !!flags.repo && !!flags.address
  if (!adding && !(sub === 'remove' && name && !Object.keys(flags).length && !mainNotProtected)) { d.write(CLOUD_USAGE); return 1 }
  if (inAgentSession(env)) { d.write(`${cliOwnerRefusal(env, true, 'change worker enrollment')}\n`); return 1 }
  // Before anything is asked of the owner, the token least of all.
  if (await loadCloudAccounts(aDir) === null) { d.write(`seeyourai: ${CLOUD_REFUSAL}\n`); return 1 }
  const why = d.ownerCheck ? await d.ownerCheck(`${adding ? 'add' : 'remove'} the Claude cloud account "${name!.slice(0, 30)}"${mainNotProtected ? ' and accept that a session could push to its default branch' : ''}`) : 'the owner must run this at a terminal'
  if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
  if (!adding) {
    const gone = await removeCloudAccount(aDir, name!)
    if (!gone.ok) { d.write(gone.status === 404 ? `seeyourai: no Claude cloud account called '${name}' (seeyourai worker cloud list)\n` : `seeyourai: ${gone.error}\n`); return 1 }
    d.write(`Removed ${cloudWorkerName(name!)}. Its open jobs end as failed; a session that runs must be stopped at claude.ai.\n`)
    return 0
  }
  if (!d.terminal?.isTTY) { d.write('seeyourai: run this at a terminal: the routine\'s token is asked for there\n'); return 1 }
  const secret = (await d.terminal.ask('The routine\'s API token (not shown): ')).trim()
  const gh = d.githubToken ? await d.githubToken() : (await githubToken(env))?.token ?? null
  const r = await addCloudRoutine(aDir, { account: name!, repo: flags.repo!, address: flags.address!, token: secret, ...(flags.label ? { label: flags.label } : {}), ...(flags.model ? { model: flags.model } : {}), mainNotProtected }, { githubToken: gh, fetch: d.fetch ?? fetch, now: (d.now ?? Date.now)() })
  if (!r.ok) { d.write(`seeyourai: ${redactSecrets(r.error, [secret])}\n`); return 1 }
  d.write(`Added. Send a job there with: seeyourai job run --on ${cloudWorkerName(name!)} --repo ${flags.repo} "<task>"\nWork there uses that account's plan.\n`)
  return 0
}

export async function runWorkerCli(args: string[], d: WorkerCliDeps): Promise<number> {
  const [verb, ...rest] = args
  const aDir = authDir(d.home)
  const now = d.now ?? Date.now
  const env = d.env ?? process.env
  // An agent may set how many jobs run at once when its owner asked, naming their words: the daemon decides (slots-ask.ts).
  if (inAgentSession(env) && verb === 'slots' && rest.includes('--said')) return await askSlots(rest, d)
  if (inAgentSession(env) && verb && (['invite', 'join', 'leave', 'approve', 'revoke', 'remove', 'rm', 'trust', 'untrust'].includes(verb) || ((verb === 'slots' || verb === 'auto-route') && rest.length > 1) || (verb === 'terminal' && rest[0] === 'on') || (verb === 'sandbox' && (rest[0] === 'install' || rest[0] === 'uninstall')) || (verb === 'local' && rest[0] !== undefined && rest[0] !== 'status') || (verb === 'auto-update' && (rest[0] === 'on' || rest[0] === 'off')))) {
    d.write(`${cliOwnerRefusal(env, true, 'change worker enrollment')}\n`)
    if (verb === 'slots') d.write(`${ASK_USAGE}\n`)
    return 1
  }
  /** One or two lines about the job sandbox when it needs the owner. */
  const sandboxNote = async (): Promise<string> => {
    const line = d.sandboxState ? sandboxStateLine(await d.sandboxState().catch(() => 'not-needed' as SandboxState)) : null
    return line && line.level !== 'ok' ? `${line.text}${line.fix ? ` Fix: ${line.fix}` : ''}\n` : ''
  }
  switch (verb) {
    case 'cloud':
      return await runCloudCli(rest, d)
    case 'sandbox':
      return await runSandboxCli(rest, { write: d.write, isTTY: d.terminal?.isTTY === true, ...(d.sandbox ?? {}) })
    case 'invite': {
      const ai = rest.indexOf('--address')
      const address = ai >= 0 ? rest[ai + 1] : undefined
      const pos = rest.filter((_, k) => ai < 0 || (k !== ai && k !== ai + 1))
      if (pos.length > 1 || (ai >= 0 && !address)) { d.write(USAGE); return 1 }
      let name = pos[0]
      if (!name) {
        // No name given: the computer's own tailnet name, when exactly one of the owner's computers is not a worker yet.
        const names = suggestWorkerNames(await d.tailnet.status().catch(() => null), (await loadWorkers(aDir)).workers)
        if (names.length !== 1) { d.write(USAGE + (names.length ? `Your computers that are not workers yet: ${names.join(', ')} (name one, as in: seeyourai worker invite ${names[0]})\n` : '')); return 1 }
        name = names[0]!
        d.write(`Naming the worker after its computer: ${name} (to use another name: seeyourai worker invite <name>)\n`)
      }
      const why = d.ownerCheck ? await d.ownerCheck(`create a join link for the worker "${name.slice(0, 60)}"`) : 'the owner must run this at a terminal'
      if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
      const base = workerEndpoint({ authDirPath: aDir, tailnet: d.tailnet, port: d.workerPort ?? workerPortFromEnv(env), address })
      // A link is only handed out if the running dashboard really answers there with this certificate.
      const endpoint = probedEndpoint(base, d.probe ?? probeCert, "Next step: open the dashboard's Computers page and choose Add worker once (that opens the worker port), then run this again")
      const r = await inviteWorker({ authDirPath: aDir, name, endpoint, now: now() })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write([
        `Join link for the worker '${r.name}' (one use, ${INVITE_MINUTES} minutes; revoke it with: seeyourai worker revoke ${r.name}):`,
        '',
        `    ${r.link}`,
        '',
        `On that computer, paste it into its dashboard's setup page, or run:`,
        `    ${r.command}`,
        `or, at that computer's own keyboard, just: seeyourai worker join`,
        `    it asks for ${r.address} and the code ${r.code}; then compare the fingerprint it shows with ${r.fingerprint}`,
        `then check: seeyourai worker status`,
        ...r.warnings.map(w => `\nWarning: ${w}`),
        '',
      ].join('\n'))
      return 0
    }
    case 'list': case 'ls': case undefined: {
      const f = await loadWorkers(aDir)
      const mine = await loadPrimary(d.home)
      const lines: string[] = []
      const legacy = await countLegacyWorkers(aDir)
      if (legacy) lines.push(LEGACY_WORKERS_NOTE)
      if (!mine && await hasLegacyPrimary(d.home)) lines.push(LEGACY_PRIMARY_NOTE)
      if (mine) lines.push(`This computer is worker '${mine.name}' of ${mine.url}.`)
      lines.push(...await cloudLines(d))
      // This computer is listed only when it was switched off: otherwise `worker local` says how it stands.
      if ((await loadLocalJobs(d.home)).off) lines.push(`This computer  ${offWords(await stillRunning(d, LOCAL_WORKER), true)}`)
      const jobs = f.workers.some(w => w.off) ? await allJobsReader(d.home)() : []
      if (f.workers.length) {
        const auto = await readAutoUpdateState(d.home)
        const live = await workerLines(d.home, f.workers, now())
        lines.push('Workers of this computer:', ...f.workers.map(w => {
          const l = live.get(w.name)
          const state = !l || l.lastSeen === null ? 'not heard from yet' : l.connected ? 'connected' : `last seen ${ago(now() - l.lastSeen)}`
          const slots = slotsWords(l?.busy ?? 0, workerCapacity(w))
          const held = l?.connected ? heldInUse(workerCapacity(w), l) : null
          const bits = [w.off ? offWords(runningOn(jobs, w.name)) : null, state, held !== null && !w.off ? `in use, so ${noNewJobWords(held)}` : null, unreachableWords(l?.unreachable, now()), w.off ? (l?.jobId ? `job ${l.jobId}` : null) : slots ? (l?.jobId ? `${slots} (job ${l.jobId})` : slots) : (l?.jobId ? `job ${l.jobId}` : 'no job'), l?.usage ?? null, l?.version ? `v${l.version}` : null, l?.harnesses.length ? `harnesses: ${l.harnesses.join(', ')}` : null, l?.needs.length ? `can: ${l.needs.join(', ')}` : null, w.autoRoute === false ? 'only jobs that name it' : null].filter(Boolean)
          const a = auto[w.name]?.enrollment === w.tokenHash ? autoUpdateWords(auto[w.name], (e, detail) => commandErrorWords(e, w.name, detail)) : null
          return `  ${w.name}  ${bits.join(' · ')}  · since ${new Date(w.createdAt).toISOString().slice(0, 16).replace('T', ' ')}${a ? `  · auto-update: ${a}` : ''}${l?.selfCheck ? `  · ${l.selfCheck}` : ''}`
        }))
        lines.push(workerAutoUpdateOn(loadGlobalConfig(d.home))
          ? 'Auto-update: on. A worker behind this computer\'s release is updated to it once no job is running (turn off: seeyourai worker auto-update off).'
          : 'Auto-update: off. Update a worker by hand: seeyourai worker update <name> (turn on: seeyourai worker auto-update on).')
      }
      const requests = openRequests(await loadApprovals(aDir), now())
      if (requests.length) lines.push('Waiting for your approval (a computer on another person\'s Tailscale account):', ...requests.map(r => `  ${r.name}  ${otherAccountWords(r)}  · approve: seeyourai worker approve ${r.name}  · decline: seeyourai worker revoke ${r.name}`))
      const open = f.invites.filter(i => i.expiresAt > now())
      if (open.length) lines.push('Open invites (revoke with: seeyourai worker revoke <name>):', ...open.map(i => `  ${i.name}  until ${new Date(i.expiresAt).toISOString().slice(11, 16)} UTC`))
      d.write((lines.length ? lines.join('\n') : 'No workers. Add one: seeyourai worker invite <name>') + '\n')
      return 0
    }
    case 'auto-update': {
      // Install-wide: do enrolled workers follow this computer's release? (workers/worker-auto-update.ts)
      const [action, ...more] = rest
      if ((action !== undefined && action !== 'status' && action !== 'on' && action !== 'off') || more.length) {
        d.write('usage: seeyourai worker auto-update [status | on | off]\n')
        return 1
      }
      if (action === 'on' || action === 'off') {
        const why = d.ownerCheck ? await d.ownerCheck(`turn worker auto-update ${action}`) : 'the owner must run this at a terminal'
        if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
        await setWorkerAutoUpdate(d.home, action === 'on')
      }
      d.write(workerAutoUpdateOn(loadGlobalConfig(d.home))
        ? 'Worker auto-update: ON. When this computer updates, each enrolled worker on an older release is updated to the same one, once no job is running there.\n'
        : 'Worker auto-update: OFF. Workers stay on their release until you update them: seeyourai worker update <name>\n')
      return 0
    }
    case 'trusted': {
      // Anyone on this computer may read the list (the file, no sign-in).
      if (rest.length) { d.write('usage: seeyourai worker trusted\n'); return 1 }
      const list = await trustedComputersNow(d.home, aDir)
      d.write(list.length ? `${list.map(n => n === LOCAL_WORKER ? `${n} (this computer)` : n).join('\n')}\n` : 'No computer is marked trusted: every job runs with the strict network rules.\n')
      return 0
    }
    case 'trust': case 'untrust': {
      // Marking a computer trusted gives its jobs normal network (setup and agent): the owner's own hand, signed in at the terminal.
      const raw = rest.length === 1 ? (rest[0] === '--this-computer' ? LOCAL_WORKER : rest[0]) : undefined
      const name = normalizeComputerName(raw)
      if (!name) { d.write(`usage: seeyourai worker ${verb} <worker> | --this-computer\n`); return 1 }
      const r = await asOwner(d, aDir, verb === 'trust' ? 'mark a computer trusted' : 'remove a computer\'s trusted mark', async call => {
        const cur = await call('/api/jobs/trusted-computers')
        const had = ((await cur.json().catch(() => null)) as { computers?: string[] } | null)?.computers ?? []
        const next = verb === 'trust' ? (had.includes(name) ? had : [...had, name]) : had.filter(c => c !== name)
        const reply = await call('/api/jobs/trusted-computers', { computers: next })
        const b = await reply.json().catch(() => null) as { computers?: string[]; error?: string } | null
        return reply.ok && b?.computers ? { ok: true as const } : { ok: false as const, error: b?.error ?? `the dashboard answered ${reply.status}` }
      })
      const res = r.ok ? r.value : r
      if (!res.ok) { d.write(`seeyourai: ${res.error}\n`); return 1 }
      const label = name === LOCAL_WORKER ? 'This computer' : `'${name}'`
      d.write(verb === 'trust'
        ? `${label} is trusted: its jobs get normal network (setup with no lists, setup and agent any public host over HTTPS, never this computer or its network). Jobs on outside input keep the strict rules. Mark only computers you own.\n`
        : `${label} is no longer trusted: its jobs run with the strict network rules again.\n`)
      return 0
    }
    case 'slots': {
      // How a worker takes jobs: Auto (by memory, CPU and free disk, up to a cap) or a fixed number, 1 to MAX_WORKER_SLOTS; and the most while someone is using it.
      // No setting given: show it. A setting: the owner, at a terminal.
      const name = rest[0] === '--this-computer' ? LOCAL_WORKER : rest[0]?.trim().toLowerCase()
      const bad = () => { d.write(SLOTS_USAGE); return 1 }
      if (!name) return bad()
      if (name === LOCAL_WORKER || name.startsWith(CLOUD_PREFIX)) return await runOwnSlots(name, rest.slice(1), d)
      // 0 is the switch, not a number of jobs: the number it had is kept for when it is on again.
      const off = rest[1] === '0'
      if (off && rest.length > 2) return bad()
      const patch: Partial<WorkerCapacity> = {}
      const flags: Record<string, keyof WorkerCapacity> = { '--cap': 'cap', '--memory': 'memoryPct', '--cpu': 'cpuPct', '--disk': 'minFreeDiskGb' }
      for (let i = off ? 2 : 1; i < rest.length; i++) {
        const t = rest[i]!
        if (t === 'auto') patch.auto = true
        else if (/^\d{1,3}$/.test(t) && i === 1) { patch.auto = false; patch.cap = Number(t) }
        else if (t === '--in-use' && /^(off|[1-9]|10)$/.test(rest[i + 1] ?? '')) patch.inUseCap = rest[++i] === 'off' ? 0 : Number(rest[i])
        else if (flags[t] && /^\d+(\.\d+)?$/.test(rest[i + 1] ?? '')) { (patch as Record<string, number>)[flags[t]!] = Number(rest[++i]) }
        else return bad()
      }
      const w = (await loadWorkers(aDir)).workers.find(x => x.name === name)
      if (!w) { d.write(`seeyourai: no worker called '${name}' (seeyourai worker list)\n`); return 1 }
      if (!off && !Object.keys(patch).length) {
        d.write(w.off ? `${name}: ${offWords(await stillRunning(d, name))}. It keeps ${capacityWords(workerCapacity(w))}. Turn it on: seeyourai worker slots ${name} auto (or a number)\n` : `${name} takes jobs: ${capacityWords(workerCapacity(w))}.\n`)
        return 0
      }
      const why = d.ownerCheck ? await d.ownerCheck(`change how many jobs ${name.slice(0, 60)} runs at once`) : 'the owner must run this at a terminal'
      if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
      if (off) {
        if (!await setWorkerTakesJobs(aDir, name, false)) { d.write(`seeyourai: no worker called '${name}' (seeyourai worker list)\n`); return 1 }
        d.write(`${name}: ${offWords(await stillRunning(d, name))}. Turn it on: seeyourai worker slots ${name} auto (or a number)\n`)
        return 0
      }
      const kept = await setWorkerCapacity(aDir, name, patch)
      // A number or auto switches it on; a change to the other limits leaves the switch as it is.
      const on = patch.auto !== undefined ? await setWorkerTakesJobs(aDir, name, true) : !w.off
      if (!kept) { d.write(`seeyourai: no worker called '${name}' (seeyourai worker list)\n`); return 1 }
      d.write(`${name} takes jobs: ${capacityWords(kept)}. It takes effect on the worker's next poll.${on ? '' : ' It is still switched off.'}\n`)
      return 0
    }
    case 'auto-route': {
      // May jobs nobody placed go to this computer? No value: show it, for anyone here. A value: the owner, signed in at a terminal.
      const name = normalizeComputerName(rest[0] === '--this-computer' ? LOCAL_WORKER : rest[0])
      const say = rest[1]?.toLowerCase()
      if (!name || rest.length > 2 || (say !== undefined && say !== 'yes' && say !== 'no')) { d.write('usage: seeyourai worker auto-route <worker> | --this-computer [yes | no]\n'); return 1 }
      const label = name === LOCAL_WORKER ? 'this computer' : name
      const words = (on: boolean) => on
        ? `Use ${label} for jobs nobody placed: yes. A job with no --on may go there.\n`
        : `Use ${label} for jobs nobody placed: no. Only a job that names it (--on ${name}) goes there; jobs already running or waiting there stay.\n`
      const w = name === LOCAL_WORKER ? null : (await loadWorkers(aDir)).workers.find(x => x.name === name)
      if (w === undefined) { d.write(`seeyourai: no worker called '${name}' (seeyourai worker list)\n`); return 1 }
      if (say === undefined) { d.write(words((w ?? await loadLocalJobs(d.home)).autoRoute !== false)); return 0 }
      const r = await asOwner(d, aDir, 'change which computers jobs are sent to', async call => {
        const reply = await call(`/api/workers/${encodeURIComponent(name)}/auto-route`, { enabled: say === 'yes' })
        const b = await reply.json().catch(() => null) as { autoRoute?: boolean; error?: string } | null
        return reply.ok && typeof b?.autoRoute === 'boolean' ? { ok: true as const, on: b.autoRoute } : { ok: false as const, error: b?.error ?? `the dashboard answered ${reply.status}` }
      })
      const res = r.ok ? r.value : r
      if (!res.ok) { d.write(`seeyourai: ${res.error}\n`); return 1 }
      d.write(words(res.on))
      return 0
    }
    case 'approve': {
      // A computer on another person's Tailscale account asked to join as <name> (docs/WORKERS.md): the owner's yes, for that one machine.
      const name = rest[0]?.trim().toLowerCase()
      if (!name || rest.length > 1 || !WORKER_NAME_RE.test(name)) { d.write('usage: seeyourai worker approve <name>   (a computer waiting to join: seeyourai worker list)\n'); return 1 }
      const req = openRequests(await loadApprovals(aDir), now()).find(p => p.name === name)
      if (!req) { d.write(`seeyourai: no computer is waiting to join as '${name}' (seeyourai worker list)\n`); return 1 }
      const why = d.ownerCheck ? await d.ownerCheck(`let ${req.machine.slice(0, 40) || 'a computer'} (signed in to ${req.login.slice(0, 60) || 'another Tailscale account'}) on another person's Tailscale account join as the worker "${name.slice(0, 60)}"`) : 'the owner must run this at a terminal'
      if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
      // Exactly the machine shown above: if another one is waiting by now, nothing is approved.
      const r = await approveWorker(aDir, name, req.identity.nodeId, now())
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write(`Approved: ${otherAccountWords(r.approval)} may join as the worker '${name}'. Only this machine: another computer of that account still cannot. Its join completes on its next try. Take it back with: seeyourai worker revoke ${name}\n`)
      return 0
    }
    case 'revoke': case 'remove': case 'rm': {
      const name = rest[0]
      if (!name || rest.length > 1) { d.write(USAGE); return 1 }
      const enrolled = await revokeWorker(aDir, name.trim().toLowerCase())
      // An approval for a computer on another person's account goes too, and an open request is declined.
      const approval = await revokeApproval(aDir, name)
      if (!enrolled && !approval) { d.write(`seeyourai: no worker or invite called '${name}' (seeyourai worker list)\n`); return 1 }
      // Its trusted mark goes with it: enrolled again under this name, it is strict until the owner marks it again.
      planMeterAt(d.home).forget(name.trim().toLowerCase())
      await forgetWorkerSteward(d.home, name.trim().toLowerCase())
      await forgetBusyHistory(d.home, name.trim().toLowerCase())
      if (await forgetTrustedComputer(d.home, name)) d.write(`'${name.trim().toLowerCase()}' is no longer marked trusted.\n`)
      d.write(`Revoked '${name}'. Its next call is refused and it stops; a job it was running ends as failed (worker revoked).\n`)
      return 0
    }
    case 'local': {
      // Jobs on THIS computer, with no worker enrolled: status, or on|off [--max N] [--memory PCT] [--cpu PCT] (the owner, signed in).
      const [action, ...more] = rest
      const opts: Record<string, number> = {}
      let bad = action !== undefined && action !== 'status' && action !== 'on' && action !== 'off'
      for (let i = 0; i < more.length && !bad; i += 2) {
        const k = more[i] === '--memory' ? 'memoryPct' : more[i] === '--cpu' ? 'cpuPct' : more[i] === '--max' ? 'maxAtOnce' : null
        const v = Number(more[i + 1])
        const [min, max] = k === 'maxAtOnce' ? [1, MAX_LOCAL_AT_ONCE] : [MIN_SHARE_PCT, MAX_SHARE_PCT]
        if (!k || action !== 'on' || !Number.isInteger(v) || v < min || v > max) bad = true
        else opts[k] = v
      }
      if (bad) {
        d.write(`usage: seeyourai worker local [status | on [--max 1-${MAX_LOCAL_AT_ONCE}] [--memory ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}] [--cpu ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}] | off]\n`)
        return 1
      }
      const autoWords = (c: { memoryPct: number; cpuPct: number; maxAtOnce?: number; room?: number | null }) =>
        `${localShareWords(c)}${typeof c.room === 'number' ? ` (room for ${c.room} now)` : ''}`
      // Reading is for anyone on this computer (an agent too): the file, no sign-in. Changing it is the owner's.
      if (action !== 'on' && action !== 'off') {
        const cfg = await loadLocalJobs(d.home)
        d.write(cfg.enabled
          ? `Jobs on this computer: ON, ${autoWords(cfg)}. Hand one over: seeyourai job run --on ${LOCAL_WORKER} "<prompt>"\n`
          : cfg.off ? `Jobs on this computer: OFF. ${offWords(await stillRunning(d, LOCAL_WORKER), true)}. Turn them on (the owner, at the terminal): seeyourai worker local on\n`
            : `Jobs on this computer: OFF. ${JOBS_OFF_CLONES_WORDS}. Turn them on (the owner, at the terminal): seeyourai worker local on\n`)
        return 0
      }
      const r = await asOwner(d, aDir, 'change jobs on this computer', async call => {
        const reply = await call('/api/local-jobs', { enabled: action === 'on', ...opts })
        const b = await reply.json().catch(() => null) as ({ enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number; room?: number | null; running?: string[]; error?: string }) | null
        return reply.ok && b ? { ok: true as const, b } : { ok: false as const, error: b?.error ?? `the dashboard answered ${reply.status}` }
      })
      const res = r.ok ? r.value : r
      if (!res.ok) { d.write(`seeyourai: ${res.error}\n`); return 1 }
      const b = res.b
      d.write(b.enabled
        ? `Jobs on this computer: ON, ${autoWords({ memoryPct: b.memoryPct ?? 80, cpuPct: b.cpuPct ?? 80, maxAtOnce: b.maxAtOnce, room: b.room ?? null })} (${b.running?.length ? `running ${b.running.join(', ')}` : 'none running'}). Hand one over: seeyourai job run --on ${LOCAL_WORKER} "<prompt>"\n`
        : `Jobs on this computer: OFF. ${offWords(await stillRunning(d, LOCAL_WORKER), true)}. Turn them on: seeyourai worker local on\n`)
      return 0
    }
    case 'claude':
      if (rest.includes('--help')) { d.write(CLAUDE_USAGE); return 0 }
      return runClaudeAccounts(rest, {
        write: d.write, ask: q => d.terminal!.ask(q),
        owner: async act => { const r = await asOwner(d, aDir, 'change the Claude accounts of this computer', act); return r.ok ? r.value : r },
      })
    case 'info': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker info <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      if (!WORKER_NAME_RE.test(name)) { d.write(`seeyourai: bad worker name '${raw}'\n`); return 1 }
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'info' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: ${commandErrorWords(r.command.error, name)}\n`); return 1 }
      const i = r.command.result as WorkerInfo
      const harnesses = (Object.entries(i.harnesses) as [string, boolean][]).filter(([, ok]) => ok).map(([k]) => aboutOfJob(k)?.bin ?? k)
      const ollama = i.aiSetup?.tools.find(t => t.id === 'ollama')
      const agents = i.agents.map(a => `${a.name} (${a.status.toLowerCase()})`)
      d.write([
        `Worker: ${name}`,
        `Version: v${i.version}`,
        `OS: ${i.os.platform} ${i.os.release} (${i.os.arch})`,
        `CPU: ${i.cpuCores} cores`,
        `Memory: ${fmtBytes(i.memory.freeBytes)} free / ${fmtBytes(i.memory.totalBytes)} total`,
        `Disk: ${i.disk ? `${fmtBytes(i.disk.freeBytes)} free / ${fmtBytes(i.disk.totalBytes)} total` : 'unknown'}`,
        `Uptime: ${fmtUptime(i.uptimeSec)}`,
        `Harnesses: ${harnesses.length ? harnesses.join(', ') : 'none'}`,
        ...(ollama?.installed ? [`Ollama models: ${ollama.models.map(m => m.id).join(', ') || 'none reported'}`] : []),
        `Agents: ${agents.length ? agents.join(', ') : 'none'}`,
        '',
      ].join('\n'))
      return 0
    }
    case 'inspect': {
      // Read-only health, the same owner sign-in as info. No path or option: the worker answers with a fixed set of facts.
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker inspect <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      if (!WORKER_NAME_RE.test(name)) { d.write(`seeyourai: bad worker name '${raw}'\n`); return 1 }
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'inspect' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: ${commandErrorWords(r.command.error, name)}\n`); return 1 }
      const i = parseWorkerInspect(r.command.result)
      if (!i) { d.write(`seeyourai: ${commandErrorWords('invalid_info', name)}\n`); return 1 }
      d.write(`${inspectLines(name, i).join('\n')}\n`)
      return 0
    }
    case 'update': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker update <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'update' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: update on '${name}' failed: ${commandErrorWords(r.command.error, name, r.command.reason)}\n`); return 1 }
      const res = (r.command.result ?? {}) as { oldVersion?: string; newVersion?: string; updated?: boolean; summary?: string }
      if (res.oldVersion && res.newVersion) {
        d.write(res.updated === false
          ? `${name}: already up to date (v${res.newVersion}).\n`
          : `Updated ${name}: v${res.oldVersion} → v${res.newVersion}.\n`)
      } else {
        d.write(`Updated ${name}: ${res.summary ?? 'done'}.\n`)
      }
      return 0
    }
    case 'restart': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker restart <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'restart' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: restart on '${name}' failed: ${commandErrorWords(r.command.error, name)}\n`); return 1 }
      d.write(`Restarted dashboard service on '${name}'.\n`)
      return 0
    }
    case 'agent': {
      const [raw, action, agent] = rest
      if (!raw || (action !== 'start' && action !== 'stop') || !agent || rest.length !== 3) {
        d.write('usage: seeyourai worker agent <name> stop|start <agent>\n')
        return 1
      }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'agent', agent, action })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: ${action} '${agent}' on '${name}' failed: ${commandErrorWords(r.command.error, name)}\n`); return 1 }
      const res = (r.command.result ?? {}) as { did?: string[] }
      d.write((res.did?.length ? res.did.join('\n') : `${action} '${agent}' on '${name}': done.`) + '\n')
      return 0
    }
    case 'join': {
      const fi = rest.indexOf('--fingerprint')
      const given = fi >= 0 ? rest[fi + 1] : undefined
      const pos = rest.filter((_, k) => fi < 0 || (k !== fi && k !== fi + 1))
      const JOIN_USAGE = "usage: seeyourai worker join              (asks for the primary and the code its Add worker dialog shows)\n       seeyourai worker join <primary>      (asks for the code)\n       seeyourai worker join <primary> <code> [--fingerprint <12345-ABCDE>]   (the one-line command Add worker shows)\n       seeyourai worker join '<link>'   (the link from Add worker; quote it)\n"
      if (pos.length > 2 || (fi >= 0 && !given) || pos.some(a => a.startsWith('--'))) { d.write(JOIN_USAGE); return 1 }
      let r: Awaited<ReturnType<typeof joinPrimary>>
      // The primary is on another person's Tailscale account: the person here says yes, at this terminal, knowing what it means. No terminal: no.
      const confirmOtherAccount = async (p: { primary: string; login: string; localUser: string }): Promise<boolean | null> => {
        if (!d.terminal?.isTTY) return null
        d.write(`\n  The primary computer (${p.primary}) is signed in to another Tailscale account${p.login ? ` (${p.login})` : ''}.\n  It will be able to run jobs on this computer as ${p.localUser}.\n\n`)
        return /^y(es)?$/i.test((await d.terminal.ask('Join it as a worker? [y/N] ')).trim())
      }
      const otherAccount = { confirmOtherAccount, say: (l: string) => d.write(l), ...(d.joinPause ? { pause: d.joinPause } : {}), ...(d.localUser ? { localUser: d.localUser } : {}) }
      if (pos.length === 1 && pos[0]!.includes('://')) {
        r = await joinPrimary(pos[0]!, { home: d.home, tailnet: d.tailnet, fetch: d.fetch, probe: d.probe, now, ...otherAccount })
      } else {
        let primary = pos[0], code = pos[1]
        if (!primary || !code) {
          if (!d.terminal?.isTTY) { d.write(JOIN_USAGE); return 1 }
          primary = primary ?? (await d.terminal.ask('Primary computer (the name or address Add worker shows): ')).trim()
          code = (await d.terminal.ask('Code (like K7P-4QX): ')).trim()
        }
        const confirm = async (fp: string): Promise<boolean | null> => {
          if (given) return given.trim().toUpperCase() === fp
          if (!d.terminal?.isTTY) { d.write('seeyourai: no terminal to confirm on; pass --fingerprint <the one shown in the Add worker dialog>\n'); return null }
          d.write([
            '',
            `  Fingerprint of the computer answering here:  ${fp}`,
            '  Fingerprint in the Add worker dialog:        look at it: it must read the same',
            '',
          ].join('\n') + '\n')
          return /^y(es)?$/i.test((await d.terminal.ask('Do they match? [y/N] ')).trim())
        }
        r = await joinPrimaryWithCode({ primary, code, confirm, port: d.workerPort }, { home: d.home, tailnet: d.tailnet, fetch: d.fetch, now, ...(d.peek ? { peek: d.peek } : {}), ...otherAccount })
      }
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write(r.text)
      if (d.service) {
        const s = await d.service.start()
        if (s.ok) d.write('Worker service started (taking jobs in the background).\n')
        else d.write(`Warning: ${s.error}\n`)
      }
      d.write(await sandboxNote())
      if (d.has) {
        for (const [tool, name, why] of [['claude', 'Claude Code', 'Jobs run in it'], ['tmux', 'tmux', 'Copies of agents run in it']] as const) {
          if (d.has(tool)) continue
          const note = installNote(tool, { has: d.has })
          d.write(`Missing on this computer: ${name}. ${why}. ${note ? `${note} ` : ''}Install it:  ${howToInstall(tool, { has: d.has })}\n`)
        }
      }
      return 0
    }
    case 'status': {
      const primary = await loadPrimary(d.home)
      if (!primary) {
        d.write(`Not joined to a primary.${await hasLegacyPrimary(d.home) ? ` ${LEGACY_PRIMARY_NOTE}` : ''} Join one: seeyourai worker join '<link>'\n`)
        return 0
      }
      const main = await createMainDashboard({ home: d.home, port: Number(env.SEEYOURAI_PEER_PORT) || (d.port ?? 4300), tlsPort: Number(env.SEEYOURAI_TLS_PORT) || 4301 }).at()
      const paused = await isWorkerPaused(d.home)
      const svc = d.service ? await d.service.status() : null
      const state = svc
        ? (svc.running && svc.retryAt !== undefined
          ? `reconnecting (${svc.lastError ?? 'the last try failed'}; next try in ${Math.max(0, Math.round((svc.retryAt - now()) / 1000))} s)`
          : (svc.running ? (paused ? 'paused (taking no jobs; seeyourai worker start resumes it)' : 'running') : paused ? 'paused' : 'stopped') + (svc.lastError ? ` (${svc.lastError})` : ''))
        : (paused ? 'paused (dashboard service is not running)' : 'not running (dashboard service is not running)')
      const lastPoll = svc && 'lastPollAt' in svc
        ? [`Last answer from the primary: ${svc.lastPollAt ? `${Math.max(0, Math.round((now() - svc.lastPollAt) / 1000))} s ago` : 'none yet'}`]
        : []
      d.write([
        `Joined to: ${primary.url} as '${primary.name}'`,
        ...(main ? [`${WORKER_WORDS} Open it: ${main}`] : []),
        `Service: ${svc?.stuck ? `STUCK, NOT taking jobs (${svc.stuck}; it restarts itself)` : state}`,
        ...lastPoll,
        `${svc?.currentJobs && svc.currentJobs.length > 1 ? `Current jobs: ${svc.currentJobs.join(', ')}` : `Current job: ${svc?.currentJob ?? 'none'}`}${svc?.instances ? ` (and ${svc.instances} live instance${svc.instances === 1 ? '' : 's'})` : ''}`,
        '',
      ].join('\n'))
      return 0
    }
    case 'terminal': {
      // This computer's own say over the owner's terminal (docs/WORKERS.md#a-terminal-on-a-worker). Off is anybody's here; on is the owner's.
      const action = rest[0] ?? 'status'
      if (rest.length > 1 || !['on', 'off', 'status'].includes(action)) { d.write('usage: seeyourai worker terminal [status | on | off]\n'); return 1 }
      if (action === 'on') {
        const why = d.ownerCheck ? await d.ownerCheck("let the primary's owner open a terminal on this computer") : 'the owner must run this at a terminal'
        if (why) { d.write(`seeyourai: ${why}\n`); return 1 }
      }
      if (action === 'on' || action === 'off') await setTerminalSwitch(d.home, action)
      const set = terminalSwitch(d.home)
      d.write(set === 'off' ? "Terminal: OFF. The primary's owner cannot open a terminal here; one that is open ends within seconds. Turn it on: seeyourai worker terminal on\n"
        : set === 'on' ? "Terminal: ON. The primary's owner can open a terminal here, as you. Turn it off: seeyourai worker terminal off\n"
        : "Terminal: on only while the primary marks this computer trusted (nothing was set here). Turn it off for good: seeyourai worker terminal off\n")
      const since = action === 'off' ? null : (d.service ? await d.service.status() : null)?.terminal?.since
      if (since) d.write(`Open now, since ${new Date(since).toLocaleTimeString()}.\n`)
      return 0
    }
    case 'stop': {
      const primary = await loadPrimary(d.home)
      if (!primary) { d.write('This computer has not joined a primary.\n'); return 0 }
      await setWorkerPaused(d.home, true)
      await d.service?.stop()
      d.write('Paused. This computer will not take new jobs until: seeyourai worker start\n')
      return 0
    }
    case 'start': {
      const primary = await loadPrimary(d.home)
      if (!primary) { d.write("seeyourai: this computer has not joined a primary: seeyourai worker join '<link>'\n"); return 1 }
      await setWorkerPaused(d.home, false)
      if (d.service) {
        const s = await d.service.start()
        if (!s.ok) { d.write(`seeyourai: ${s.error}\n`); return 1 }
      }
      d.write(`Started worker '${primary.name}' (taking jobs from ${primary.url}).\n`)
      d.write(await sandboxNote())
      return 0
    }
    case 'leave': {
      const left = await leavePrimary(d.home)
      await d.service?.stop()
      d.write(left ? 'Left. This computer takes no more jobs (on the primary, also run: seeyourai worker revoke <name>).\n' : 'This computer has not joined a primary.\n')
      if (existsSync(SANDBOX_PROFILE)) d.write(`The job sandbox exception is still installed (it needs root to remove). To remove it: ${UNINSTALL_COMMAND}\n`)
      return 0
    }
    case 'run': {
      if (!d.run) { d.write('seeyourai: worker run is not available here\n'); return 1 }
      const r = await runWorker({ lastInput: lastInputAgo, ...d.run, home: d.home, tailnet: d.tailnet })
      if ('error' in r) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write(r.stopped === 'revoked' ? 'This worker was revoked by its primary; stopped.\n' : 'Stopped.\n')
      return r.stopped === 'revoked' ? 3 : 0
    }
  }
  d.write(USAGE)
  return 1
}
