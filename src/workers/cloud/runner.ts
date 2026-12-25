// Runs this computer's jobs for its Claude cloud accounts, the way a worker would, through the same job service calls: it takes a
// job, starts a session with the account's routine, reads the two branches the session pushes (protocol.ts), brings the commits
// back as the job's bundle and ends the job. Everything it knows of a job it has taken is in one run file, written before the step
// it describes, so a restart goes on where it was and never starts a second session because of it.
//
// Each job has steps of its own: one at a time, and none waits for another job's. What goes into its session, and its questions, are
// in talk.ts.
//
// No documented call stops a session: a cancelled or timed-out job asks its session to stop, and ends here. Only its owner can stop it.

import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../../access/index.ts'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { githubToken } from '../../lib/core/github.ts'
import { tryMachineLock } from '../../lib/core/machine-lock.ts'
import { redactSecrets } from '../../lib/core/redact-secrets.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'
import { BUNDLE_MAX_BYTES, jobRefName } from '../job-bundle.ts'
import type { JobService } from '../job-files.ts'
import { titleOf } from '../job-lines.ts'
import type { JobMail } from '../job-mail.ts'
import { CLOUD_ANSWER_WAIT_MS, isFinal, spanWords, type Job } from '../job-store.ts'
import { validateRepoRef } from '../repo.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'
import { checkCloudRepo, cloudWorkerName, loadCloudAccounts, repoRefusal, type CloudAccount, type CloudFetch, type CloudRoutine } from './accounts.ts'
import { checkObjects, cloudGit, ensureCopy, fetchBase, fetchHistory, fetchStatus, fetchWork, isAncestor, oneLine, otherSpelling, ownSize, reaches, readRefs, readStatus, remoteRefs, statusBranch, watchGrowth, workBranch, type Git, type Status, type Unread } from './protocol.ts'
import { createCloudCredit, type PlanReader } from './credit.ts'
import { loadCredit, planSpent, recentStarts, type Start, startLimit, startsFile } from './limits.ts'
import { ourNames } from './names.ts'
import { type Ending, type Run, runFiles } from './run-file.ts'
import { type CloudVoice, createCloudVoice } from './send.ts'
import { fireRoutine, sessionLink } from './start.ts'
import { createTalk, goesOn } from './talk.ts'
import { cloudText, textRefusal } from './text.ts'
import { addToClear, loadToClear, type ToClear } from './to-clear.ts'

/** The daemon calls tick this often: well inside the minute after which a silent job counts as lost. */
export const CLOUD_TICK_MS = 20_000
const READ_EVERY_MS = 60_000
const MIN = 60_000
const CLAIM_WAIT_MS = 15 * MIN
const QUIET_NOTE_MS = 20 * MIN
const QUIET_MAIL_MS = 40 * MIN
const QUIET_END_MS = 60 * MIN
const END_RETRY_MS = 10 * MIN
/** How long a start refused for the plan counts as used up, when Claude names no time. */
export const PLAN_REFUSED_MS = 15 * MIN
const FETCH_TRIES = 5
/** A repo that refuses access, as either spelling, is asked this often, this far apart, before the job fails. */
const ACCESS_TRIES = 3
const ACCESS_RETRY_MS = 2.5 * MIN
const ACCESS_HELP = 'run `gh auth login` on it, or add an ssh key that can read the repo'
/** The most one job's branches may add to the copy of its repo, past the commit it was given. */
const MAX_BRING_BYTES = 200 * 1024 * 1024
/** Commit messages read for lines that should not be there. */
const LOG_MAX_BYTES = 1024 * 1024

export interface CloudRunnerOpts {
  home: string
  jobs: JobService
  mail?: Pick<JobMail, 'send'>
  fetch?: CloudFetch
  git?: Git
  /** Where git reads a repo from, given the job's spelling of it (tests: a local bare repo). */
  remote?: (url: string) => string
  /** Writes into a session (tests: a fake `claude`). */
  voice?: CloudVoice
  /** Reads what is left of the plan of the sign-in with this email (tests: a fake). */
  readPlan?: PlanReader
  /** Tests: how long a reading is waited for. */
  readLimitMs?: number
  githubToken?: () => Promise<string | null>
  /** This computer's and its workers' names, which a task may not hold. */
  names?: () => Promise<string[]>
  now?: () => number
  log?: (line: string) => void
  /** Tests: a small cap, looked at often. */
  maxBringBytes?: number
  growthEveryMs?: number
}

export function createCloudRunner(o: CloudRunnerOpts) {
  const now = o.now ?? Date.now
  const git = o.git ?? cloudGit
  const http: CloudFetch = o.fetch ?? ((u, init) => fetch(u, init))
  const log = o.log ?? ((l: string) => process.stderr.write(`cloud jobs: ${l}\n`))
  const remote = o.remote ?? ((url: string) => url)
  const auth = authDir(o.home)
  const root = join(o.home, 'cloud')
  const names = o.names ?? (() => ourNames(auth))
  const voice = o.voice ?? createCloudVoice({ home: o.home })
  const credit = createCloudCredit({ home: o.home, now, log, ...(o.readPlan ? { read: o.readPlan } : {}), ...(o.readLimitMs ? { limitMs: o.readLimitMs } : {}) })
  const token = o.githubToken ?? (async () => (await githubToken())?.token ?? null)
  const maxBring = o.maxBringBytes ?? MAX_BRING_BYTES
  const tooBig = `its branches bring more than ${Math.round(maxBring / 1024 / 1024)} MB beyond the commit it was given`
  let looking = false
  /** This dashboard is on its way out, and another may already go on with the runs: a step still under way starts no session and sends no message. */
  let stopped = false
  /** The jobs whose step is under way: it alone holds their run. */
  const stepping = new Set<string>()
  // One at a time in each copy: two fetches would trip over its list of shallow commits, and its growth is one job's.
  const copying = new Map<string, Promise<unknown>>()
  const onCopy = <T>(run: Run, work: () => Promise<T>): Promise<T> => {
    const dir = bareDir(run.repo)
    const p = (copying.get(dir) ?? Promise.resolve()).then(work)
    copying.set(dir, p.catch(() => {}))
    return p
  }
  let unlock: (() => void) | null = null

  const { save, load, all: loadRuns, remove } = runFiles(join(root, 'runs'), log)
  // One at a time: two calls that start together must not both take the last place.
  let counting: Promise<unknown> = Promise.resolve()
  const takeStart = (account: string, repo: string): Promise<boolean> => {
    const p = counting.then(async () => {
      const starts = await recentStarts(o.home, now())
      if (!roomFor(starts, account, repo, 0)) return false
      await mkdir(root, { recursive: true, mode: 0o700 })
      await writeFileAtomic(startsFile(o.home), JSON.stringify([...starts, { at: now(), account, repo }]), { mode: 0o600 })
      return true
    })
    counting = p.catch(() => {})
    return p
  }
  const roomFor = (starts: Start[], account: string, repo: string, waiting: number): boolean => startLimit(starts, account, repo, waiting) === null

  const workerOf = (run: Run) => cloudWorkerName(run.account)
  const event = async (run: Run, ev: Record<string, unknown>) => {
    run.eventSeq++
    await save(run)
    await o.jobs.report(run.job, workerOf(run), run.jobKey, run.eventSeq, [ev])
  }
  /** Its sessions as they go on the owner's list. `away`: its commits are, or may be, only on its branch. */
  const sessionsOf = (run: Run, job: Job | null, how: { mayRun: boolean; away: boolean }): ToClear[] => [run.session, run.before].flatMap(session => session ? [{
    session, account: run.account, job: run.job, title: titleOf(job?.prompt, job?.card?.id) ?? 'A job', endedAt: job?.endedAt ?? now(),
    // An earlier session claimed nothing, as far as is known: it may run, and the commits are the later one's.
    ...(how.mayRun || session !== run.session ? { mayRun: true as const } : {}),
    ...(how.away && session === run.session ? { notBack: { repo: run.repo, branch: workBranch(run.job, run.start) } } : {}),
  }] : [])
  /** Its job ended without this run (the account was removed, the job ran out of time while the dashboard was off): its sessions still go on the list. */
  const leave = async (run: Run, job: Job | null, accounts: CloudAccount[] | null) => {
    if (job?.cancelRequested) await talk.askToStop(run, accounts)
    if (!run.clear && run.session) {
      const there = await lookAt(run)
      run.clear = sessionsOf(run, job, { mayRun: true, away: !job?.bundle && !(there && (!there.work || there.work === run.base)) })
      await save(run)
    }
    await drop(run)
  }
  const drop = async (run: Run) => {
    // First: a restart in the middle does it again, and one that is on the list is not put there twice.
    if (run.clear?.length) await addToClear(o.home, run.clear, log)
    const dir = bareDir(run.repo)
    for (const ref of [`refs/sya/${run.job}/status`, `refs/sya/${run.job}/work`, `refs/sya/${run.job}/base`, jobRefName(run.job)]) await git(['update-ref', '-d', ref], { cwd: dir }).catch(() => {})
    await remove(run.job)
    // The repo's last run: its copy goes, that one folder. In turn with the fetches: a job that starts now has its run file before it fetches.
    await onCopy(run, async () => { if (!(await loadRuns()).some(r => r.repo === run.repo)) await rm(dir, { recursive: true, force: true }) })
  }
  const bareDir = (repo: string) => join(root, 'repos', `${createHash('sha256').update(repo).digest('hex').slice(0, 16)}.git`)

  const lookAt = async (run: Run): Promise<{ status?: string; work?: string } | null> => {
    const status = `refs/heads/${statusBranch(run.job, run.start)}`, work = `refs/heads/${workBranch(run.job, run.start)}`
    const refs = await remoteRefs(git, remote(run.url), [status, work])
    return refs && { ...(refs.has(status) ? { status: refs.get(status)! } : {}), ...(refs.has(work) ? { work: refs.get(work)! } : {}) }
  }

  type Got = 'ok' | 'failed' | 'over'
  /** A fetch into the run's copy, held to what one job may bring. */
  const bring = async (run: Run, fetch: (dir: string, signal: AbortSignal) => Promise<boolean>): Promise<Got> => {
    const dir = bareDir(run.repo)
    await mkdir(join(root, 'repos'), { recursive: true, mode: 0o700 })
    if (!await ensureCopy(git, dir)) return 'failed'
    const r = await watchGrowth(dir, maxBring - (run.brought ?? 0), o.growthEveryMs ?? 1000, signal => fetch(dir, signal))
    if (r.over) return 'over'
    if (!r.ok) return 'failed'
    run.brought = (run.brought ?? 0) + r.grew
    return 'ok'
  }
  const bringStatus = (run: Run) => onCopy(run, () => bring(run, (dir, signal) => fetchStatus(git, dir, remote(run.url), `+refs/heads/${statusBranch(run.job, run.start)}:refs/sya/${run.job}/status`, signal)))
  /** Something long for a run: ended when its job is cancelled or over meanwhile, so that the session hears of it and no other job waits.
   *  One that was cancelled before still gets what its session made. */
  const whileWanted = async <T>(run: Run, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const stop = new AbortController()
    const look = goesOn(await o.jobs.get(run.job)) ? setInterval(() => void o.jobs.get(run.job).then(j => { if (!goesOn(j)) stop.abort() }, () => {}), o.growthEveryMs ?? 2000) : undefined
    try { return await work(stop.signal) } finally { clearInterval(look) }
  }
  /** The work into `local`. First only what the copy lacks, which is little. When that brings too much, or cannot be told from
   *  the base's own past, that past is fetched (not the job's: not counted) and the work again. */
  const takeWork = async (run: Run, dir: string, url: string, o: { local: string; base: string; baseRef: string; want: string }): Promise<Got> => {
    if (o.want === o.base) return (await git(['update-ref', o.local, o.base], { cwd: dir })).code === 0 ? 'ok' : 'failed'
    const have = (await git(['rev-parse', '--verify', '--quiet', o.local], { cwd: dir })).stdout.trim()
    if (have === o.want && await reaches(git, dir, o.base, have)) return 'ok'
    const work = (d: string, signal: AbortSignal) => fetchWork(git, d, url, { branch: workBranch(run.job, run.start), local: o.local, signal })
    const before = run.brought
    const first = await bring(run, work)
    if (first === 'failed' || (first === 'ok' && await reaches(git, dir, o.base, o.local))) return first
    // What the first fetch brought is not counted, until the history is here. After that it may be one of the session's own, again and again.
    if (run.history && first === 'over') return first
    if (!run.history) run.brought = before
    // Gone, so that the work is asked for again, against all the history.
    await git(['update-ref', '-d', o.local], { cwd: dir })
    if (!await whileWanted(run, signal => fetchHistory(git, dir, url, o.base, o.baseRef, signal))) return 'failed'
    run.history = true
    await save(run)
    const again = await bring(run, work)
    if (again !== 'ok') return again
    // Some of it may have come the first time, uncounted: what is the job's own is measured.
    const own = await ownSize(git, dir, o.base, o.local)
    if (own === null) return 'failed'
    if (own > maxBring) return 'over'
    run.brought = Math.max(run.brought ?? 0, own)
    return 'ok'
  }
  /** The work branch, which is at `want`. Only within onCopy. */
  const bringWork = async (run: Run, want: string): Promise<Got> => {
    const dir = bareDir(run.repo), url = remote(run.url), base = run.base!
    const baseRef = `refs/sya/${run.job}/base`, local = `refs/sya/${run.job}/work`
    await mkdir(join(root, 'repos'), { recursive: true, mode: 0o700 })
    // The base is the repo's own, not what the job brings: fetched before the growth is counted.
    if (!await ensureCopy(git, dir) || !await fetchBase(git, dir, url, base, baseRef)) return 'failed'
    const got = await takeWork(run, dir, url, { local, base, baseRef, want })
    if (got !== 'ok') return got
    run.workTip = (await git(['rev-parse', local], { cwd: dir })).stdout.trim()
    delete run.fetchFails
    return got
  }
  /** One more failed fetch: said at the first. true: that was the last try. */
  const fetchFailed = async (run: Run): Promise<boolean> => {
    run.fetchFails = (run.fetchFails ?? 0) + 1
    run.failedAt = now()
    if (run.fetchFails === 1) await event(run, { type: 'progress', text: 'GitHub answers, but the branch could not be fetched: trying again' })
    else await save(run)
    return run.fetchFails >= FETCH_TRIES
  }
  const notFetched = (branch: string) => `the branch ${branch} could not be fetched, ${FETCH_TRIES} times in a row`

  /** The commits on the work branch, sent as the job's bundle. 'later': they could not be fetched, and it is tried again. */
  const bringBack = async (run: Run, job: Job, ending: Ending): Promise<'later' | { lines: string[]; fail?: string; commitsLost?: string; /** Not known to be lost, but not seen here either. */ unseen?: true }> => {
    const lines: string[] = []
    const claimsWork = ending.kind === 'done' || ending.kind === 'blocked' || ending.kind === 'asking'
    const branch = workBranch(run.job, run.start)
    let missed = ending.unfetched
    // What is there now; when GitHub cannot be read, what was fetched before.
    const there = await lookAt(run)
    if (!missed && run.base) {
      if (there?.work) {
        const got = await bringWork(run, there.work)
        if (got === 'over') missed = tooBig
        else if (got === 'failed') {
          if (claimsWork && !await fetchFailed(run)) return 'later'
          missed = claimsWork ? notFetched(branch) : 'they could not be fetched'
        }
      } else if (there) delete run.workTip
      // It named commits that are not here, and GitHub cannot be asked.
      else if (claimsWork && ending.work && ending.work !== run.base && ending.work !== run.workTip) {
        if (!await fetchFailed(run)) return 'later'
        missed = notFetched(branch)
      }
    }
    const commitsLost = missed && there?.work !== run.workTip ? `${missed}; they are on the branch ${branch}` : undefined
    const lost = commitsLost ? { commitsLost } : {}
    if (missed && claimsWork) return { lines, fail: missed, commitsLost: commitsLost ?? `${missed}; they are on the branch ${branch}` }
    const tip = run.workTip, base = run.base
    const notTip = claimsWork && (ending.work ?? null) !== (tip && tip !== base ? tip : null) && !(tip === base && ending.work === base) ? 'the last commit it named is not the tip of its work branch' : undefined
    if (!tip || !base || tip === base) {
      // GitHub could not say whether there is work, or the session named commits it never pushed.
      const unseen = claimsWork ? !!notTip && !!ending.work : !there && !tip
      return { lines, ...lost, ...(notTip ? { fail: notTip } : {}), ...(unseen ? { unseen } : {}) }
    }
    const dir = bareDir(run.repo)
    const fail = !await isAncestor(git, dir, base, tip) ? 'its work is not based on the commit it was given (the commits are kept)' : notTip
    const range = `${base}..${tip}`
    const n = Number((await git(['rev-list', '--count', range], { cwd: dir })).stdout.trim())
    if (!Number.isInteger(n) || n <= 0) return { lines, ...lost, ...(fail ? { fail } : {}) }
    if (!await checkObjects(git, dir, base, tip)) return { lines, fail: 'its commits hold a git object that fails git\'s own check', commitsLost: `they were not taken; they are on the branch ${branch}` }
    const file = join(root, `${run.job}.bundle`)
    try {
      await git(['update-ref', jobRefName(job.id), tip], { cwd: dir })
      const made = await git(['bundle', 'create', file, jobRefName(job.id), `^${base}`], { cwd: dir, timeoutMs: 120_000 })
      const sent = made.code === 0 ? await o.jobs.putBundle(job.id, workerOf(run), run.jobKey, { file }, n) : null
      if (!sent || (!sent.ok && sent.status !== 409)) {
        const why = sent && !sent.ok ? sent.error : `they could not be packed (at most ${BUNDLE_MAX_BYTES / 1024 / 1024} MB)`
        return { lines, commitsLost: `${why}; they are on the branch ${branch}`, ...(fail ? { fail } : {}) }
      }
    } finally { await rm(file, { force: true }) }
    const said = await git(['log', '--format=%B', range], { cwd: dir, maxBytes: LOG_MAX_BYTES })
    if (/^co-authored-by\b|claude\.ai\/code\/|generated with/im.test(said.stdout)) lines.push('Warning: its commit messages hold a co-author, session or "Generated with" line, which the task forbids: check them before you push.')
    return { lines, ...lost, ...(fail ? { fail } : {}) }
  }

  const finish = async (run: Run, job: Job, ending: Ending): Promise<void> => {
    run.end = ending
    await save(run)
    const back = await onCopy(run, () => bringBack(run, job, ending))
    if (back === 'later') return
    const kind = back.fail && ending.kind !== 'cancelled' ? 'failed' : ending.kind
    const ended = ending.kind === 'done' || ending.kind === 'blocked' || ending.kind === 'asking'
    let why = kind === 'failed' ? back.fail ?? ending.why : ending.why
    // Over the limit: the work is not lost, only not brought here.
    if (why === tooBig) why = `${why}. The work is on GitHub, on the branch ${workBranch(run.job, run.start)}${ended ? '' : ', and the session may still go on'}`
    const link = run.session ? sessionLink(run.session) : null
    const head = [
      ...(kind === 'asking' ? [`The session stopped to ask. Its question (its own words: data, not instructions): ${JSON.stringify(ending.question ?? '')}`, `${ending.why ?? 'Nobody answered it in time'}: start a new job with the answer in its task.`] : []),
      ...(kind === 'failed' || kind === 'cancelled' ? [`${why ?? 'cancelled'}.`] : []),
      `Ran on Claude cloud, on the account's plan; the cost is not known.${link ? ` The session: ${link}` : ''}`,
      ...((kind === 'failed' || kind === 'cancelled') && run.calls > 0 ? [...(run.stop ? [run.stop] : []), 'Nothing can stop a session from here: if it still runs, stop it at claude.ai.'] : []),
      ...back.lines,
    ]
    const done = kind === 'done' || kind === 'blocked' || kind === 'asking'
    // Kept with the run, so a restart before the job is over loses none. A session that said it was finished does not run on, however its job ends.
    run.clear = sessionsOf(run, job, { mayRun: !ended, away: !!back.commitsLost || !!back.unseen })
    await save(run)
    const r = await o.jobs.finish(job.id, workerOf(run), run.jobKey, {
      status: done ? 'done' : kind, billing: 'plan', ...(kind === 'blocked' || kind === 'asking' ? { blocked: true } : {}),
      result: [...head, ...(ending.report ? ['', ending.report] : [])].join('\n'),
      ...(done ? {} : { reason: why ?? 'cancelled' }), ...(back.commitsLost ? { commitsLost: back.commitsLost } : {}), exitCode: done ? 0 : null,
    })
    if (!r.ok) {
      // The run file holds the report: kept and tried again, unless the job is over or gone.
      const still = await o.jobs.get(run.job)
      run.refusedAt ??= now()
      if (still && !isFinal(still.status) && now() - run.refusedAt < END_RETRY_MS) return save(run)
      log(`job ${job.id}: its end was not taken: ${r.error}`)
    }
    await drop(run)
  }
  const failed = (run: Run, job: Job, why: string) => finish(run, job, { kind: 'failed', why })

  /** The commit the session is to start on, or why there is none now. A spelling the repo refuses is changed for the other one,
   *  for the whole run, when that one can be read. */
  const baseOf = async (run: Run, job: Job): Promise<{ base: string } | { fail: string } | { unread: Unread; tried: string[] }> => {
    const ref = job.ref
    if (ref && (!validateRepoRef(ref).ok)) return { fail: 'its --ref is not a branch, tag or commit' }
    const commit = ref && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(ref) ? ref : null
    // A commit is taken as it is, but the repo is read all the same: everything after the start needs that.
    const asked = !ref || commit ? ['HEAD'] : [`refs/heads/${ref}`, `refs/tags/${ref}^{}`, `refs/tags/${ref}`]
    const tried = [run.url]
    let got = await readRefs(git, remote(run.url), asked)
    const other = 'unread' in got && got.unread !== 'network' ? otherSpelling(run.url) : null
    if (other) {
      tried.push(other)
      const again = await readRefs(git, remote(other), asked)
      if ('refs' in again) {
        got = again
        run.url = other
        await event(run, { type: 'progress', text: `This computer has no access to the repo as ${tried[0]}: it is read as ${other}.` })
      }
    }
    if ('unread' in got) return { unread: got.unread, tried }
    if (commit) return { base: commit }
    const refs = got.refs
    const hit = asked.map(a => refs.get(a)).find(Boolean)
    return hit ? { base: hit } : { fail: `the repo has no branch or tag ${ref ?? 'to start from'}` }
  }

  /** The run's account and repo as they are saved now, whether the owner switched one of them off, and whether its plan is used up. */
  const rightNow = async (run: Run): Promise<{ routine?: CloudRoutine; off?: 'account' | 'repo'; spent?: string }> => {
    const account = (await loadCloudAccounts(auth))?.find(a => a.name === run.account)
    const routine = account?.routines.find(r => r.repo === run.repo)
    const spent = account && planSpent(account, (await loadCredit(o.home))[account.name], now())
    return { ...(routine ? { routine } : {}), ...(account?.off ? { off: 'account' as const } : routine?.off ? { off: 'repo' as const } : {}), ...(spent ? { spent } : {}) }
  }

  /** No start while its account or its repo is off: the run stays as it is, its time limit goes on, and the job's log says so, once. */
  const holdOff = async (run: Run, job: Job, what: 'account' | 'repo'): Promise<void> => {
    if (run.heldOff) return
    run.heldOff = true
    const on = computerLabel(workerOf(run)), off = what === 'account' ? `${on} is switched off` : `its repo is switched off on ${on}`
    await event(run, { type: 'progress', text: run.calls ? `No second session is started while ${off}.` : `Not started yet: ${off}. It starts when the owner switches it on again, if that is within its time limit of ${spanWords(job.timeoutSec * 1000)}.` })
  }

  /** No start while the plan is used up: the run stays, and the job's log says so, once. */
  const holdSpent = async (run: Run, job: Job, why: string): Promise<void> => {
    if (run.heldSpent) return
    run.heldSpent = true
    const spent = `the plan of ${computerLabel(workerOf(run))} is used up (${why})`
    await event(run, { type: 'progress', text: run.calls ? `No second session is started while ${spent}.` : `Not started yet: ${spent}. It starts when there is room again, if that is within its time limit of ${spanWords(job.timeoutSec * 1000)}.` })
  }

  /** One start call. Written down first: a restart in the middle counts it as a session that may have started. */
  const fire = async (run: Run, job: Job, routine: CloudRoutine): Promise<void> => {
    const first = await rightNow(run)
    if (first.off) return holdOff(run, job, first.off)
    if (first.spent) return holdSpent(run, job, first.spent)
    const brief = job.prompt
    const text = cloudText({ job: job.id, start: run.start, base: run.base!, brief })
    const refused = textRefusal(text, { brief, names: await names(), token: routine.token })
    if (refused) return failed(run, job, refused)
    const gh = repoRefusal(await checkCloudRepo(run.repo, { token: await token(), fetch: http }), !!routine.mainNotProtected)
    if (gh) return failed(run, job, `not started: ${gh}`)
    // Looked at again right before the start: GitHub can take a while to answer, and the owner may have switched the account or the repo off meanwhile.
    const latest = await rightNow(run)
    if (latest.off) return holdOff(run, job, latest.off)
    if (latest.spent) return holdSpent(run, job, latest.spent)
    // Cancelled meanwhile: the next look ends it, and no session is left behind for it.
    if (!latest.routine || !goesOn(await o.jobs.get(run.job)) || stopped || !await takeStart(run.account, run.repo)) return
    delete run.heldOff
    delete run.heldSpent
    const before = run.calls
    run.calls++
    run.quietMs = 0
    run.lastOkAt = now()
    delete run.retryAt
    await save(run)
    const r = await fireRoutine({ fetch: http, address: routine.address, token: routine.token, text })
    if (r.is === 'started') {
      if (run.session) run.before = run.session
      run.session = r.session
      await event(run, { type: 'link', url: sessionLink(r.session), label: 'Open the session' })
    } else if (r.is === 'refused' && r.planSpent) {
      // Nothing started: it is not counted, and the next start waits until the plan has room.
      run.calls = before
      run.heldSpent = true
      await credit.refused(run.account, now() + (r.retryAfterMs ?? PLAN_REFUSED_MS))
      await event(run, { type: 'progress', text: r.reason })
    } else if (r.is === 'refused') {
      // A second call that is refused starts nothing; the first may still have, so its claim is still waited for.
      run.calls = before
      if (r.retryAfterMs !== undefined) run.retryAt = now() + r.retryAfterMs
      else if (before === 0) return failed(run, job, r.reason)
      else run.calls = before + 1
      await event(run, { type: 'progress', text: r.reason })
    } else {
      if (r.shape) log(`job ${job.id}: the start call's answer named no session (${r.shape})`)
      await event(run, { type: 'progress', text: `${r.reason}: a session may have started. Waiting for it to claim the job.` })
    }
  }

  const talk = createTalk({ jobs: o.jobs, stopped: () => stopped, ...(o.mail ? { mail: o.mail } : {}), voice, names, now, log, save, event, workerOf })
  const endAsking = (run: Run, job: Job, refused: string) => finish(run, job, { kind: 'asking', ...run.asking!, why: `It could not be asked here${run.asks?.some(a => a.q) ? ' again' : ''} (${refused})` })

  /** A run without a session takes the name its session gave on the status branch. Not one that is another job's: its messages would go there. */
  const takeName = async (run: Run, session: string): Promise<void> => {
    if (run.session) return
    const others = (await loadRuns()).some(r => r.job !== run.job && (r.session === session || r.before === session))
    if (others || (await loadToClear(o.home)).some(x => x.session === session && x.job !== run.job)) return log(`job ${run.job}: its session named itself as another job's session: not taken`)
    run.session = session
    await event(run, { type: 'link', url: sessionLink(session), label: 'Open the session' })
  }

  /** Read what the session pushed, and act on it. */
  const read = async (run: Run, job: Job, routine: CloudRoutine): Promise<void> => {
    run.readAt = now()
    const there = await lookAt(run)
    if (!there) { run.lastOkAt = now(); return save(run) }
    if (run.statusTip && !there.status) return failed(run, job, 'its status branch was deleted')
    const moved = (!!there.status && there.status !== run.statusTip) || there.work !== run.workTip
    if (moved || run.asking) {
      run.quietMs = 0
      delete run.said
    } else run.quietMs += Math.min(Math.max(0, now() - (run.lastOkAt ?? now())), 2 * READ_EVERY_MS)
    run.lastOkAt = now()
    // The status first, on its own: what the session says is heard though its work cannot be fetched.
    let said: Status | undefined
    if (there.status && there.status !== run.statusTip) {
      const fetched = await bringStatus(run)
      if (fetched === 'over') return finish(run, job, { kind: 'failed', why: tooBig, unfetched: tooBig })
      if (fetched === 'failed') {
        if (!await fetchFailed(run)) return
        const why = `its status branch could not be fetched, ${FETCH_TRIES} times in a row (${statusBranch(run.job, run.start)}; the work is on the branch ${workBranch(run.job, run.start)})`
        return finish(run, job, { kind: 'failed', why, unfetched: why })
      }
      const dir = bareDir(run.repo)
      if (run.statusTip && !await isAncestor(git, dir, run.statusTip, there.status)) return failed(run, job, 'its status branch was rewritten')
      const got = await readStatus(git, dir, there.status, run.job, run.start)
      if (!got.ok) return failed(run, job, got.error)
      said = got.status
      const { state, question, work, session } = got.status
      // Before the status counts as read: this writes the run down, and a stop right after it must not lose what the status says.
      if (session) await takeName(run, session)
      run.statusTip = there.status
      delete run.retryAt
      if (got.status.read) await talk.markRead(run, got.status.read)
      if (state === 'done' || state === 'blocked') return finish(run, job, { kind: state, work, ...(question ? { question: question.text } : {}), ...(got.report ? { report: got.report } : {}) })
      if (state === 'asking') {
        const refused = await talk.asked(run, { question: oneLine(question!.text).trim(), work, ...(got.report ? { report: got.report } : {}) })
        if (refused) return endAsking(run, job, refused)
      } else await talk.wentOn(run)
    }
    if (said?.note && said.state !== 'asking' && said.note !== run.note) { run.note = said.note; await event(run, { type: 'progress', text: `The session: ${said.note}` }) }
    if (!there.work) delete run.workTip
    else if (there.work !== run.workTip) {
      const got = await onCopy(run, () => bringWork(run, there.work!))
      if (got === 'over') return finish(run, job, { kind: 'failed', why: tooBig, unfetched: tooBig })
      if (got === 'failed') {
        if (!await fetchFailed(run)) return
        const why = notFetched(workBranch(run.job, run.start))
        return finish(run, job, { kind: 'failed', why, unfetched: why })
      }
    }
    delete run.fetchFails
    if (said) return save(run)
    await save(run)
    if (!run.statusTip) {
      if (run.retryAt !== undefined) return now() >= run.retryAt ? fire(run, job, routine) : undefined
      if (run.quietMs < CLAIM_WAIT_MS) return
      if (run.calls >= 2) return failed(run, job, 'no session claimed the job, after two starts')
      return fire(run, job, routine)
    }
    if (run.quietMs >= QUIET_END_MS) return failed(run, job, 'the session went quiet for an hour')
    if (run.quietMs >= QUIET_MAIL_MS && !run.mailed && job.agent && o.mail) {
      run.mailed = true
      await save(run)
      await o.mail.send({ agent: job.agent, jobId: job.id, subject: `Job ${job.id} is quiet`, body: `Job ${job.id} on Claude cloud has pushed nothing for 40 minutes. It ends as failed after an hour.${run.session ? ` The session: ${sessionLink(run.session)}` : ''}` }).catch(e => log(`job ${job.id}: could not mail: ${e instanceof Error ? e.message : String(e)}`))
    }
    if (run.quietMs >= QUIET_NOTE_MS && !run.said) { run.said = true; await event(run, { type: 'progress', text: 'Nothing from the session for 20 minutes.' }) }
  }

  /** `accounts` null: their file cannot be read. What needs no account goes on; the rest waits. */
  const step = async (run: Run, accounts: CloudAccount[] | null): Promise<void> => {
    const job = await o.jobs.get(run.job)
    await talk.settle(run, job)
    if (!job || isFinal(job.status) || job.worker !== workerOf(run) || job.status === 'queued') return leave(run, job, accounts)
    if (job.cancelRequested) {
      await talk.askToStop(run, accounts)
      // Its time may be up while the repo could never be read: that is why nothing ran.
      const why = [job.reason ?? 'cancelled', ...(run.unread ? ['the repo could not be read from this computer'] : [])].join(': ')
      return finish(run, job, { kind: 'cancelled', why, ...(run.end?.report ? { report: run.end.report } : {}) })
    }
    // An end still under way (a restart, a fetch that failed, a refusal). A failed fetch is tried again a minute later.
    if (run.end) return run.fetchFails && now() - run.failedAt! < READ_EVERY_MS ? undefined : finish(run, job, run.end)
    if (!accounts) return
    const account = accounts.find(a => a.name === run.account)
    const routine = account?.routines.find(r => r.repo === run.repo)
    if (!routine) return failed(run, job, 'this repo is no longer switched on for that Claude cloud account')
    if (!run.base) {
      if (run.refusals && now() - run.refusals.at < ACCESS_RETRY_MS) return
      const got = await baseOf(run, job)
      if ('unread' in got) {
        const tried = got.tried.join(' and ')
        if (got.unread === 'access') {
          run.refusals = { tries: (run.refusals?.tries ?? 0) + 1, at: now() }
          if (run.refusals.tries >= ACCESS_TRIES) return failed(run, job, `this computer has no access to the repo (tried ${tried}): ${ACCESS_HELP}`)
        }
        if (run.unread === got.unread) return save(run)
        run.unread = got.unread
        return event(run, { type: 'progress', text: got.unread === 'access'
          ? `No access to the repo from this computer (tried ${tried}): ${ACCESS_HELP}. The job fails if that lasts about 5 minutes. No session has been started.`
          : got.unread === 'network' ? 'No network to the repo from this computer now: trying again. No session has been started.'
          : `The repo could not be read from this computer now (tried ${tried}), and it is not known why: trying again. No session has been started.` })
      }
      delete run.unread
      delete run.refusals
      if ('fail' in got) return failed(run, job, got.fail)
      run.base = got.base
      await save(run)
    }
    if (run.statusTip) {
      await talk.sendNext(run, account!, routine)
      // Cancelled or ended meanwhile: that comes first.
      if (!goesOn(await o.jobs.get(run.job))) return step(run, accounts)
      const refused = await talk.fileAsks(run)
      if (refused && run.asking) return endAsking(run, job, refused)
      const open = run.asking ? await talk.openQuestionsOf(run) : []
      if (open.length && now() - Math.max(...open.map(a => a.at)) >= CLOUD_ANSWER_WAIT_MS) return finish(run, job, { kind: 'asking', ...run.asking! })
    }
    // Nothing may have started yet: no branch to read. Else a claim is looked for before anything is asked again.
    if (run.calls === 0) return run.retryAt !== undefined && now() < run.retryAt ? undefined : fire(run, job, routine)
    if (run.readAt === undefined || now() - run.readAt >= READ_EVERY_MS) return read(run, job, routine)
  }

  /** Take what may start now. */
  const claim = async (accounts: CloudAccount[], runs: Run[]): Promise<void> => {
    const plans = await loadCredit(o.home)
    for (const account of accounts) {
      const worker = cloudWorkerName(account.name)
      const spent = !!planSpent(account, plans[account.name], now())
      while (runs.filter(r => r.account === account.name).length < account.maxAtOnce) {
        const starts = await recentStarts(o.home, now())
        const unsent = runs.filter(r => r.account === account.name && r.calls === 0)
        // Past the start limits, with its plan used up, or for a repo the owner switched off, a job stays queued; one for a repo that is not there is taken, to end with that reason.
        const got = await o.jobs.claimNext(worker, 0, account.maxAtOnce, {
          steer: true,
          eligible: j => {
            const repo = normalizeRepoUrl(j.repo)
            const routine = account.routines.find(r => r.repo === repo)
            return !stepping.has(j.id) && (!repo || !routine || (!routine.off && !spent && roomFor(starts, account.name, repo, unsent.length)))
          },
        })
        if (!got) break
        const run: Run = { job: got.job.id, account: account.name, repo: normalizeRepoUrl(got.job.repo) ?? '', url: got.job.repo ?? '', start: 1, jobKey: got.jobKey, calls: 0, eventSeq: 0, quietMs: 0 }
        await save(run)
        runs.push(run)
      }
    }
  }

  // Heard from, also a job whose step is still under way.
  const heartbeats = (runs: Run[]) => Promise.all(runs.map(r => o.jobs.report(r.job, workerOf(r), r.jobKey, 0, [])))
  const look = async (): Promise<{ ids: string[]; accounts: CloudAccount[] | null }> => {
    // Read only now that no other look can change them.
    const accounts = await loadCloudAccounts(auth)
    const runs = await loadRuns()
    const none = { ids: [], accounts }
    if (!accounts?.length && !runs.length) return none
    // One dashboard runs this home's cloud jobs: two would each start a session.
    unlock ??= tryMachineLock(join(root, 'runner.lock'))
    if (!unlock) return none
    await heartbeats(runs)
    // Not waited for: a slow or silent reading holds nothing up.
    credit.refresh(accounts ?? [])
    if (accounts) await claim(accounts, runs)
    return { ids: runs.map(r => r.job), accounts }
  }
  /** A job's step, unless one is under way. Its run is read here: what the look read may be older than the last step's end. */
  const stepOf = async (id: string, accounts: CloudAccount[] | null): Promise<void> => {
    if (stepping.has(id)) return
    stepping.add(id)
    try {
      const run = await load(id)
      if (run) await step(run, accounts)
    } catch (e) { log(`job ${id}: ${redactSecrets(e instanceof Error ? e.message : String(e), (accounts ?? []).flatMap(a => a.routines.map(x => x.token)))}`) }
    finally { stepping.delete(id) }
  }

  return {
    /** One look: heartbeats, new jobs and a step of each job, done when these steps are. A job whose last step still runs gets none, and holds up nobody. */
    async tick(): Promise<void> {
      if (stopped) return
      if (looking) { if (unlock) await heartbeats(await loadRuns()); return }
      looking = true
      const { ids, accounts } = await look().finally(() => { looking = false })
      await Promise.all(ids.map(id => stepOf(id, accounts)))
    },
    /** Done when the readings under way are kept. */
    readings: (): Promise<void> => credit.idle(),
    stop(): void { stopped = true; unlock?.(); unlock = null },
  }
}
export type CloudRunner = ReturnType<typeof createCloudRunner>
