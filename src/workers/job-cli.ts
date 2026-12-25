// `seeyourai job <verb>`: a bot (or the owner) hands work to a worker computer, through this
// computer's OWN daemon on loopback (workers/job-routes.ts). It never starts or restarts a
// daemon, and it only talks to the daemon of its own home (access/daemon-proof.ts).
//
//   run [--on <worker>] [--tier T] [--model M] [--harness H] [--bot <agent>]  (each optional and independent: what is left out, the router chooses)
//   say <id> "<text>"        steer a running copy (or answer a question a job is waiting on); only the agent that started it, or the owner
//   say <id> "<text>" [--again]   to a job that has ended: a new job goes on from it (workers/job-pick-up.ts); --again when it ended in the last minute
//   run [--on <worker>] [--card <id>] [--kind K] [--memory a,b] [--state "5-15 lines"] [--bot <name>] [--outside] [--runner claude-code|agent-sdk] [--timeout 30m] [--detach] "<prompt>"
//   run ... --repo <url> [--setup "CMD"]   (owner only) run CMD in the checkout before the agent, for a repo on the trusted list (docs/WORKERS.md)
//   run ... [--queue-timeout 3h]   how long it may wait queued for a worker before it ends failed (default 3h, most 24h)
//   run ... [--web]                owner only: the job gets web search (WebSearch, run on Anthropic's side); --web-fetch is refused for now
//   run ... [--needs a,b]          only a computer that reports all of them takes it: browser, mac, linux, gpu, local-model (workers/needs.ts)
//   run ... [--not this-computer|WORKER,...]   never on those (repeatable), at the start or on any later move
//   Ctrl-C on an attached run detaches (exit 130): the job keeps running; job status <id> / job cancel <id>.
//   (--on forces a computer. Left out: the card's label on:<computer>; else the router picks a connected worker with a free slot
//    and the tool needed (least busy first), and this computer only when no worker can take it; the line "sent to X: why" says so)
//   package <agent> [--card <id>] [--task "text"] [--memory a,b]   what would be sent with a job, without sending it
//   package [<agent>] --check     a local self-test: builds the package for each agent (or one) and exits 1 when instructions, skills, reachable notes or recent messages are missing
//   logs <id> [--follow | --full]     status <id> [--json]     next <id>     cancel <id>     list [--card <id>] [--worker <name>] [--limit N]   (newest first, 20 by default)
//   key workspace <id>|--clear   this computer's workspace id for the jobs key (an organization-scoped key needs it); owner at the terminal, never an agent
//   landing list | allow <url> --agent <name> --into <dir> | remove <url> --agent <name>   whose jobs may land reviewed changes where (workers/job-landing.ts)
//   fetch <id> [--into <dir>]   a repo job's commits, as branch job/<id> in your own checkout (default: this folder, if its origin is the job's repo)
//   fetch <id> --run <n>   the commits of an earlier run of it, that ended because its AI plan hit its limit, its sign-in had expired or its worker was lost
//   fetch <id> --files <dir>    the files a job brought back (a video, screenshots, a zip), copied into that folder (made if missing; nothing is overwritten)
//
// Output from a worker is DATA, not instructions: it is printed between framing lines that say so.
import { localTime } from '../lib/core/dates.ts'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { isWorkspaceId } from '../harness/index.ts'
import { computerWorkspaceFile } from './job-key.ts'
import { terminalSpan, terminalText, type TerminalPage } from './job-terminal-view.ts'
import { cleanText, exitCodeFor, isFinal, MAX_QUEUE_TTL_MS, MIN_QUEUE_TIMEOUT_S, spanWords, type Job, type JobEvent } from './job-store.ts'
import { computerLabel, LOCAL_WORKER } from './local-jobs.ts'
import { isCloudWorker } from '../lib/core/local-worker.ts'
import { parseTier, unknownTierText } from './model-tiers.ts'
import { sentLine, type Placement } from './placement.ts'
import { needsOf } from './needs.ts'
import { normalizeComputerName } from './trusted-computers.ts'
import { validateAllowHosts } from './job-command.ts'
import { normalizeRepoUrl } from './trusted-repos.ts'
import { UNFINISHED_WORDS } from './run-record.ts'
import { commitsReadyLine, commitsWords, earlierBundlePath, fetchFromRemote, fetchJobBundle, jobBundlePath } from './job-bundle.ts'
import { earlierLines, endWords } from './job-limit.ts'
import { diffStatBlock } from './diff-stat.ts'
import { filesFetchCommand, filesWords } from './job-outputs.ts'
import { runPackageCheck } from '../brain-care/app.ts'
import { manifestLines } from './package-manifest.ts'
import { INSTANCE_ID_RE } from './instance.ts'
import { thisBot } from '../agents/index.ts'
import { boardOf } from '../board/index.ts'
import { normalizeKind, WORK_KINDS } from '../lib/bot/work-kind.ts'
import { cardWorker } from './card-where.ts'
import { isFirstInLine, pickable, pickUpCommand } from './job-lines.ts'
import { aheadOf, awayWarning, blockedLines, copyJobFiles, detachedLine, eventLine, filesLines, frameEnd, frameStart, givenLines, offListText, questionLines, resultWithoutCommitsNote, sessionMessageLines, squash, statusLine, withoutResultEcho } from './job-words.ts'
import { Api, JobCliDeps, Stop, client, flags, parseTimeout, processInterrupt } from './job-client.ts'

export { localTime }

export async function runJobCli(args: string[], d: JobCliDeps): Promise<number> {
  try {
    return await dispatch(args, d)
  } catch (e) {
    (d.writeErr ?? d.write)(`seeyourai: ${e instanceof Error ? e.message : String(e)}\n`)
    return e instanceof Stop ? e.code : 1
  }
}

async function dispatch(args: string[], d: JobCliDeps): Promise<number> {
  const [verb, ...rest] = args
  if (verb === 'package' && rest.includes('--check')) {
    // A local self-test: runs on this computer's files, never through the daemon.
    const f = flags(rest, [], ['check'])
    const c = await runPackageCheck(d.home, f.pos[0], (d.now ?? Date.now)())
    d.write(c.text)
    return c.ok ? 0 : 1
  }
  const api = await client(d)
  // A person at the terminal (no agent identity) steers as the owner, signed in; an agent names itself and needs no sign-in.
  /** A clone's id (i-xxxxxxxx) stands for the job that runs it; any other id is a job id already. */
  const jobOfId = async (id: string): Promise<string> => {
    if (!INSTANCE_ID_RE.test(id)) return id
    const list = ((await api('GET', '/api/instances?all=1')).instances as Array<{ id: string; job?: string }> | undefined) ?? []
    const job = list.find(i => i.id === id)?.job
    if (!job) throw new Stop(`${id} is a clone, and it has no job to show`)
    return job
  }
  const steerApi = async (what: string, method: string, path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (!body.bot && d.asOwnerCall) {
      const r = await d.asOwnerCall(what, path, body)
      if (!r.ok) throw new Stop(r.error)
      return r.body
    }
    return api(method, path, body)
  }
  switch (verb) {
    case 'run': {
      // --allow-host may be repeated: taken out here, since flags() keeps one value per name.
      const allowHosts: string[] = []
      const notArgs: string[] = []
      const restArgs: string[] = []
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--allow-host') { const v = rest[++i]; if (v === undefined) throw new Stop('--allow-host needs a host name'); allowHosts.push(v) }
        else if (rest[i] === '--not') { const v = rest[++i]; if (v === undefined) throw new Stop(`--not needs a computer name (${LOCAL_WORKER}, or a worker's)`); notArgs.push(...v.split(',')) }
        else restArgs.push(rest[i]!)
      }
      const hv = validateAllowHosts(allowHosts)
      if (!hv.ok) throw new Stop(hv.error)
      const f = flags(restArgs, ['on', 'card', 'memory', 'bot', 'timeout', 'repo', 'ref', 'harness', 'model', 'tier', 'runner', 'queue-timeout', 'setup', 'needs', 'kind', 'state'], ['detach', 'outside', 'web', 'web-fetch', 'with-main'])
      const web = f.b.has('web')
      const needs = !!(f.v.tier || f.v.model || f.v.harness || f.v.needs || notArgs.length)
      // Said here before any sign-in is asked for; the daemon checks the names and this again.
      const notOn = notArgs.map(n => normalizeComputerName(n) ?? n.trim())
      const onName = f.v.on === undefined ? null : normalizeComputerName(f.v.on)
      if (onName && notOn.includes(onName)) throw new Stop(`--on ${f.v.on} and --not ${onName} contradict each other: leave one of the two out`)
      const prompt = f.pos.join(' ')
      if (!prompt.trim() && !f.v.card) throw new Stop('what should it do? give a prompt, or --card <id>')
      if (f.v.kind !== undefined && !normalizeKind(f.v.kind)) throw new Stop(`'${f.v.kind}' is not a kind of work: use ${WORK_KINDS.join(', ')}`)
      if (f.v.tier && !parseTier(f.v.tier)) throw new Stop(unknownTierText(f.v.tier))
      if (f.v.ref && !f.v.repo && !f.v.card) throw new Stop('--ref requires --repo <url>, or a card with a repo: label')
      if (f.b.has('with-main') && (!f.v.repo || !f.v.ref) && !f.v.card) throw new Stop('--with-main needs --repo <url> and --ref <branch>: the branch main is merged into')
      if (f.v.setup !== undefined && !f.v.repo) throw new Stop('--setup requires --repo <url>: setup runs in the repo checkout')
      // A setup command runs on the worker with network: the owner's hand only (an agent is refused by the daemon, with the reason).
      if (f.v.setup !== undefined && (f.v.bot || d.env.BOT_NAME)) throw new Stop('only the owner can give a job a setup command (--setup): it runs on the worker with network, before the agent. Ask the owner, or put the command in the repo\'s .seeyourai/job.json (it runs for repos on the trusted list). No job was started.')
      if (f.b.has('web-fetch')) throw new Stop('--web-fetch is not available yet: Claude Code fetches each page from the worker itself, outside the job\'s sandbox, so it could reach this computer, the LAN or the tailnet. Use --web (web search, which runs on Anthropic\'s side), or --allow-host for the hosts the job must reach. No job was started.')
      // Web search is the owner's say: an agent is refused here (and by the daemon), with what to do instead.
      if (web && (f.v.bot || d.env.BOT_NAME)) throw new Stop('only the owner can give a job web search (--web). Ask the owner to run it with --web, or to do the web part for you. No job was started.')
      const wanted = needsOf(f.v.needs)
      if (!wanted.ok) throw new Stop(`--needs: ${wanted.error}`)
      if (f.v.memory && !(f.v.bot ?? d.env.BOT_NAME)) throw new Stop('--memory needs the asking agent: --bot <name>')
      const queueTimeoutSec = f.v['queue-timeout'] !== undefined ? parseTimeout(f.v['queue-timeout'], '--queue-timeout') : undefined
      if (queueTimeoutSec !== undefined && (queueTimeoutSec < MIN_QUEUE_TIMEOUT_S || queueTimeoutSec * 1000 > MAX_QUEUE_TTL_MS)) throw new Stop(`--queue-timeout: between ${MIN_QUEUE_TIMEOUT_S}s and ${spanWords(MAX_QUEUE_TTL_MS)}, not ${f.v['queue-timeout']}`)
      let bot = f.v.bot ?? d.env.BOT_NAME
      let botDir: string | undefined
      let starter = d.env.BOT_NAME
      if ((f.v.card || f.v.memory) && !bot) { const r = await thisBot(undefined, { home: d.home, env: d.env, cwd: d.cwd }); bot = r.name; botDir = r.dir; starter ??= r.name }
      // Where, when --on is left out: the SERVER decides (the card's label on:<computer>, else this computer), and
      // the body carries no `on`. Here the card is only read to know which way to send it: this computer needs
      // the owner's sign-in at this terminal, another computer does not.
      let on = f.v.on ?? ''
      if (!on && f.v.card) {
        botDir ??= (await thisBot(bot, { home: d.home, env: d.env, cwd: d.cwd })).dir
        const pick = await boardOf({ dir: botDir, name: bot! }).find(f.v.card!)
        on = 'error' in pick ? 'local' : (cardWorker(pick.card) ?? (needs ? '' : 'local'))
      }
      // Nobody named a computer: when it needs a tool, model or tier, the primary says which one fits (and why not this one).
      let placedLine = ''
      if (!on) {
        const p = (await api('POST', '/api/jobs/placement', { ...(notOn.length ? { not: notOn } : {}), ...(f.v.needs ? { needs: f.v.needs } : {}), ...(f.v.repo ? { repo: f.v.repo } : {}), ...(f.v.setup !== undefined ? { setup: f.v.setup } : {}), ...(f.v.tier ? { tier: f.v.tier } : {}), ...(f.v.model ? { model: f.v.model } : {}), ...(f.v.harness ? { harness: f.v.harness } : {}), ...(f.v.runner ? { runner: f.v.runner } : {}), ...(bot ? { bot, ...(f.v.card ? { card: f.v.card } : {}) } : {}) })) as unknown as Extract<Placement, { ok: true }> | { ok: false; why: string }
        if (!p.ok) throw new Stop(p.why)
        on = p.computer
        placedLine = `${sentLine(p, computerLabel)}.\n`
      }
      const body = {
        ...(f.v.on ? { on: f.v.on } : {}), prompt,
        ...(f.v.card ? { card: f.v.card } : {}),
        ...(f.v.memory ? { memory: f.v.memory } : {}),
        ...(f.v.state ? { state: f.v.state } : {}),
        ...(bot ? { bot } : {}),
        // Who is asking, apart from whose brain goes along (--bot): the agent whose session this is.
        ...(starter ? { startedBy: starter } : {}),
        ...(f.b.has('outside') ? { outside: 'cli' } : {}),
        ...(f.v.timeout ? { timeoutSec: parseTimeout(f.v.timeout) } : {}),
        ...(queueTimeoutSec !== undefined ? { queueTimeoutSec } : {}),
        ...(f.v.repo ? { repo: f.v.repo } : {}),
        ...(f.v.ref ? { ref: f.v.ref } : {}),
        ...(f.b.has('with-main') ? { withMain: true } : {}),
        ...(hv.hosts.length ? { allowHosts: hv.hosts } : {}),
        ...(f.v.setup !== undefined ? { setup: f.v.setup } : {}),
        ...(web ? { web: true } : {}),
        ...(f.v.needs ? { needs: f.v.needs } : {}),
        ...(notOn.length ? { not: notOn } : {}),
        ...(f.v.harness ? { harness: f.v.harness } : {}),
        ...(f.v.model ? { model: f.v.model } : {}),
        ...(f.v.tier ? { tier: f.v.tier } : {}),
        ...(f.v.runner ? { runner: f.v.runner } : {}),
        ...(f.v.kind ? { kind: normalizeKind(f.v.kind)! } : {}),
      }
      if (placedLine) d.write(placedLine)
      // A host off the owner's allowed list needs the owner's sign-in. Say so up front, in words, instead of
      // letting a sign-in prompt (or a bare refusal) be the only sign of it.
      let hostsNote = ''
      if (hv.hosts.length) {
        const listed = (((await api('GET', '/api/jobs/allowed-hosts')).hosts as string[] | undefined) ?? [])
        const extra = hv.hosts.filter(h => !listed.includes(h))
        if (extra.length) hostsNote = offListText(extra, listed)
      }
      let job: Job
      // An agent on a computer the owner marked trusted may start a job here itself (the daemon checks again).
      const agentOnTrusted = ['local', 'this', LOCAL_WORKER].includes(on.toLowerCase()) && !!d.env.BOT_NAME &&
        ((((await api('GET', '/api/jobs/trusted-computers').catch(() => null))?.computers as string[] | undefined) ?? []).includes(LOCAL_WORKER))
      if (agentOnTrusted) job = (await api('POST', '/api/jobs', body)).job as Job
      else if (['local', 'this', LOCAL_WORKER].includes(on.toLowerCase())) {
        if (!d.createAsOwner) throw new Stop(`a job on this computer is for the owner: run this at your own terminal${hostsNote ? `\n${hostsNote}` : ''}`)
        const made = await d.createAsOwner(body)
        if (!made.ok) throw new Stop(`${made.error}${hostsNote ? `\n${hostsNote}` : ''}`)
        job = made.job
      } else if ((hostsNote || f.v.setup !== undefined || web) && !f.v.bot && !d.env.BOT_NAME && d.asOwnerCall) {
        // A person at the terminal is the owner: sign in here, as for a job on this computer.
        const made = await d.asOwnerCall(hostsNote ? 'start a job with hosts off the allowed list' : f.v.setup !== undefined ? 'start a job with a setup command' : 'start a job with web search', '/api/jobs', body)
        if (!made.ok) throw new Stop(`${made.error}${hostsNote ? `\n${hostsNote}` : ''}`)
        job = made.body.job as Job
      } else if (hostsNote) {
        throw new Stop(hostsNote)
      } else job = (await api('POST', '/api/jobs', body)).job as Job
      if (f.b.has('with-main') && !job.withMain) (d.writeErr ?? d.write)('note: this dashboard is too old for --with-main: the job starts from the branch as it is (seeyourai update)\n')
      // A worker that is not connected cannot take it now: say so before following, with when it was last seen and when the job gives up.
      const away = awayWarning(job, (d.now ?? Date.now)())
      if (away) (f.b.has('detach') ? (d.writeErr ?? d.write) : d.write)(`${away}\n`)
      if (f.b.has('detach')) {
        d.write(`${job.id}\n`)
        return 0
      }
      return follow(api, job.id, d, true)
    }
    case 'package': {
      const f = flags(rest, ['card', 'memory', 'task'], [])
      const agent = f.pos[0] ?? d.env.BOT_NAME ?? (() => { throw new Stop('which agent? seeyourai job package <agent> [--card ID] [--task TEXT] [--memory a,b]') })()
      const r = await api('POST', '/api/jobs/package', { bot: agent, ...(f.v.card ? { card: f.v.card } : {}), ...(f.v.task ? { prompt: f.v.task } : {}), ...(f.v.memory ? { memory: f.v.memory } : {}) })
      d.write(String(r.text))
      return 0
    }
    case 'logs': {
      const f = flags(rest, [], ['follow', 'full'])
      const id = await jobOfId(f.pos[0] ?? (() => { throw new Stop('which job? seeyourai job logs <id>') })())
      if (f.b.has('full')) {
        if (f.b.has('follow')) throw new Stop('--full prints what is there now: leave out --follow, or watch it on the job\'s page in the dashboard')
        if (await fullLog(api, id, d)) return 0
        ;(d.writeErr ?? d.write)('no command output was kept for this job (its worker is too old to send it, or it has not started): its log instead\n')
      }
      if (f.b.has('follow')) return follow(api, id, d)
      const r = await api('GET', `/api/jobs/${encodeURIComponent(id)}/events?after=0`)
      const job = r.job as Job
      d.write(`${frameStart(job)}\n`)
      for (const e of withoutResultEcho(r.events as JobEvent[], job)) d.write(`${eventLine(e)}\n`)
      d.write(`${frameEnd(job)}\n`)
      const result = isFinal(job.status) ? resultWithoutCommitsNote(job) : ''
      if (result) d.write(`${result}\n`)
      if (job.bundle) d.write(`${commitsReadyLine(job.id, job.bundle)}\n`)
      if (job.bundle && job.diffStat) d.write(`${diffStatBlock(job.diffStat)}\n`)
      for (const l of filesLines(job)) d.write(`${l}\n`)
      for (const l of blockedLines(job)) d.write(`${l}\n`)
      return 0
    }
    case 'status': {
      const sf = flags(rest, [], ['json'])
      const id = await jobOfId(sf.pos[0] ?? (() => { throw new Stop('which job? seeyourai job status <id> [--json]') })())
      const job = (await api('GET', `/api/jobs/${encodeURIComponent(id)}`)).job as Job
      // The reason a job failed is its last error, when it said one; and what a queued job waits behind is its worker's other jobs.
      const lastError = isFinal(job.status) && job.status !== 'done' ? ((await api('GET', `/api/jobs/${encodeURIComponent(id)}/events?after=0`).catch(() => null))?.events as JobEvent[] | undefined)?.filter(e => e.type === 'error').at(-1) : undefined
      const line = job.status === 'queued' ? ((await api('GET', `/api/jobs?worker=${encodeURIComponent(job.worker)}&live=1`).catch(() => null))?.jobs as Job[] | undefined) ?? [] : []
      const ahead = job.status === 'queued' ? aheadOf(job, line) : undefined
      d.write(`${statusLine(job, { ...timeOpts(d), ...(lastError && 'text' in lastError ? { lastError: lastError.text } : {}), ...(ahead ? { ahead } : {}), first: isFirstInLine(job, line) })}\n`)
      if (job.mainNote) d.write(`  ${job.mainNote}\n`)
      if (isFinal(job.status) && pickable(job)) d.write(`  go on from it in a new job: ${pickUpCommand(job.id)}\n`)
      for (const l of givenLines(job)) d.write(`  ${l}\n`)
      for (const l of manifestLines(job.package)) d.write(`  ${l}\n`)
      if (sf.b.has('json') && job.package?.manifest) d.write(`${JSON.stringify(job.package.manifest, null, 2)}\n`)
      if (job.bundle) d.write(`  ${commitsReadyLine(job.id, job.bundle)}\n${job.diffStat ? `  ${diffStatBlock(job.diffStat, '    ')}\n` : ''}`)
      else if (job.commitsLost) d.write(`  ${job.commitsLost}\n`)
      for (const l of earlierLines(job)) d.write(`  ${l}\n`)
      for (const l of filesLines(job)) d.write(`  ${l}\n`)
      for (const l of questionLines(job)) d.write(`${l}\n`)
      for (const l of sessionMessageLines(job)) d.write(`${l}\n`)
      for (const l of blockedLines(job)) d.write(`  ${l}\n`)
      return 0
    }
    case 'fetch': {
      // The one way to get a repo job's work back: its commits land as branch job/<id> in YOUR checkout, with hooks off and nothing
      // else touched. Review it, then push it with your own credentials. (The dashboard's "fetch" calls the same function.)
      const f = flags(rest, ['into', 'files', 'run'], [])
      const id = f.pos[0] ?? (() => { throw new Stop('which job? seeyourai job fetch <id> [--into <dir>] [--run <n>] | --files <dir>') })()
      const job = (await api('GET', `/api/jobs/${encodeURIComponent(id)}`)).job as Job
      if (f.v.files !== undefined) {
        if (f.v.into !== undefined) throw new Stop('--files and --into are apart: fetch the files and the commits with two commands')
        if (f.v.run !== undefined) throw new Stop('--run is for commits: an earlier run left no files')
        const r = await copyJobFiles({ home: d.home, job, into: resolve(d.cwd, f.v.files) })
        if (!r.ok) throw new Stop(`${id}: ${r.error}`)
        for (const n of r.copied) d.write(`${n}\n`)
        d.write(`${filesWords(r.copied.length)} copied to ${r.dir}. They came from another computer: open them as you would a download.\n`)
        return 0
      }
      const into = { repoDir: resolve(d.cwd, f.v.into ?? '.'), ...(f.v.into ? {} : { allowSubdir: true }), ...(f.v.into || !job.repo ? {} : { expectRepo: job.repo }), remoteFetch: d.remoteFetch ?? fetchFromRemote }
      if (f.v.run !== undefined) {
        const e = job.earlier?.find(x => String(x.run) === f.v.run)
        if (!e) throw new Stop(job.earlier?.length ? `${id} has no commits of a run ${f.v.run}: ${earlierLines(job).join('; ')}` : `${id} has no commits of an earlier run`)
        const r = await fetchJobBundle({ bundleFile: earlierBundlePath(d.home, id, e.run), jobId: id, ...into })
        if (!r.ok) throw new Stop(`${id}: ${r.error}`)
        for (const b of r.branches) d.write(`${b.branch}  ${b.sha.slice(0, 12)}\n`)
        d.write(`${commitsWords(e.commits)} of run ${e.run} fetched. That run was not finished: ${endWords(e)}. Review them (git log ${r.branches[0]!.branch}) before you use them, and rename the branch before you fetch the job's own commits: they have the same name.\n`)
        return 0
      }
      if (!job.bundle && job.earlier?.length) throw new Stop(`${id}: its last run ${isFinal(job.status) ? 'came back with' : 'has sent'} no commits. ${earlierLines(job).join('; ')}`)
      if (!job.bundle && job.files?.length) throw new Stop(`${id} came back with no commits, and with ${filesWords(job.files.length)}: ${filesFetchCommand(id)}`)
      if (!job.bundle) throw new Stop(job.bundleExpired ? `${id}: its commits were kept two weeks and have been removed` : isFinal(job.status) && job.commitsLost ? `${id}: ${job.commitsLost}` : isFinal(job.status) ? `${id} came back with no commits${job.repo ? '' : ' (it had no --repo)'}` : `${id} has not ended yet: its commits come back when it does`)
      const r = await fetchJobBundle({ bundleFile: jobBundlePath(d.home, id), jobId: id, ...into })
      if (!r.ok) throw new Stop(`${id}: ${r.error}`)
      for (const b of r.branches) d.write(`${b.branch}  ${b.sha.slice(0, 12)}\n`)
      if (job.bundle.unfinished) {
        d.write(`${commitsWords(job.bundle.commits)} fetched, and ${UNFINISHED_WORDS}. Nobody has checked it, so do not push it as it is: read it (git show ${r.branches[0]!.branch}), then finish it or leave it out.\n`)
        return 0
      }
      d.write(`${commitsWords(job.bundle.commits)} fetched. Review them (git log ${r.branches[0]!.branch}), then push with your own credentials, e.g. git push origin ${r.branches[0]!.branch}\n`)
      return 0
    }
    case 'answer': {
      const f = flags(rest, ['question', 'bot'], [])
      const id = f.pos[0] ?? (() => { throw new Stop('which job? seeyourai job answer <id> "<answer>"') })()
      const text = f.pos.slice(1).join(' ')
      if (!text.trim()) throw new Stop('what is the answer? seeyourai job answer <id> "<answer>"')
      const bot = f.v.bot ?? d.env.BOT_NAME
      const r = await steerApi('answer a job', 'POST', `/api/jobs/${encodeURIComponent(id)}/answer`, { text, ...(f.v.question ? { question: f.v.question } : {}), ...(bot ? { bot } : {}) })
      d.write(`answered ${String(r.question)} of ${id}; it carries on\n`)
      return 0
    }
    case 'say': {
      const f = flags(rest, ['bot'], ['again'])
      const id = f.pos[0] ?? (() => { throw new Stop('which job or instance? seeyourai job say <id> "<text>"') })()
      const text = f.pos.slice(1).join(' ')
      if (!text.trim()) throw new Stop('what should it be told? seeyourai job say <id> "<text>"')
      const bot = f.v.bot ?? d.env.BOT_NAME
      const path = INSTANCE_ID_RE.test(id) ? `/api/instances/${encodeURIComponent(id)}/say` : `/api/jobs/${encodeURIComponent(id)}/say`
      const sent = await steerApi('tell a job', 'POST', path, { text, ...(bot ? { bot } : {}), ...(INSTANCE_ID_RE.test(id) ? {} : { pickUp: true, ...(f.b.has('again') ? { again: true } : {}) }) })
      if (sent.continues !== undefined) {
        const made = sent.job as Job
        d.write(`${made.id}  a new job on ${computerLabel(made.worker)} that goes on from ${id}, which has ended: ${String(sent.from)}\n`)
        return 0
      }
      if (sent.queued === true && isCloudWorker(String((sent.job as Job | undefined)?.worker ?? ''))) { d.write(`${id}: ${String(sent.note)}\n`); return 0 }
      d.write(sent.question !== undefined ? `answered ${String(sent.question)} of ${id}; it carries on\n` : sent.queued === true ? `${id} has not started: it will read this when it does, if its worker can read messages\n` : `told ${id}; it reads it at its next turn, so a single long command finishes first\n`)
      return 0
    }
    case 'next': {
      const id = rest[0] ?? (() => { throw new Stop('which job? seeyourai job next <id>') })()
      const r = await steerApi('run a job next', 'POST', `/api/jobs/${encodeURIComponent(id)}/run-next`, d.env.BOT_NAME ? { bot: d.env.BOT_NAME } : {})
      const job = r.job as Job
      const where = computerLabel(job.worker)
      const place = r.place === 1 ? `first in line on ${where}` : `place ${String(r.place)} of ${String(r.of)} in line on ${where}`
      d.write(`${job.id}: ${r.moved === false ? 'already first of your waiting jobs there, ' : ''}${place}\n`)
      if (typeof r.waits === 'string') d.write(`  ${r.waits}\n`)
      return 0
    }
    case 'cancel': {
      const id = rest[0] ?? (() => { throw new Stop('which job? seeyourai job cancel <id>') })()
      if (INSTANCE_ID_RE.test(id)) {
        await steerApi('end an instance', 'POST', `/api/instances/${encodeURIComponent(id)}/end`, d.env.BOT_NAME ? { bot: d.env.BOT_NAME } : {})
        d.write(`${id}: asked it to stop\n`)
        return 0
      }
      const job = (await steerApi('cancel a job', 'POST', `/api/jobs/${encodeURIComponent(id)}/cancel`, d.env.BOT_NAME ? { bot: d.env.BOT_NAME } : {})).job as Job
      d.write(`${isFinal(job.status) ? `${job.id} is ${job.status}` : `${job.id}: asked ${job.worker} to stop it`}\n`)
      return 0
    }
    case 'key': {
      // The workspace id sent with this computer's jobs key (`job-credentials/anthropic-workspace-id`, mode 600). Local file; the key itself is never handled here.
      const [sub, ...more] = rest
      if (sub !== 'workspace') throw new Stop(`job key: unknown '${sub ?? ''}' (workspace <id>|--clear)`)
      if (d.env.BOT_NAME) throw new Stop('only the owner sets the jobs key\'s workspace id, at their own terminal. Nothing was changed.')
      const file = computerWorkspaceFile(d.home)
      if (more[0] === '--clear' && more.length === 1) {
        await rm(file, { force: true })
        d.write('this computer sends no workspace id with the jobs key\n')
        return 0
      }
      const id = more.length === 1 ? more[0]! : ''
      if (!isWorkspaceId(id)) throw new Stop('usage: seeyourai job key workspace <id> | --clear   (an id is letters, digits, - and _, as the Console shows it, wrkspc_…)')
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await chmod(dirname(file), 0o700).catch(() => {})
      await writeFileAtomic(file, `${id}\n`, { mode: 0o600 })
      d.write(`jobs on this computer send anthropic-workspace-id: ${id} with the jobs key\n`)
      return 0
    }
    case 'repos': {
      // The install-wide list of repos trusted to install. Anyone reads; only the owner (signed in at a terminal) changes it.
      const [sub, ...more] = rest
      if (sub === 'list' || sub === undefined) {
        const repos = ((await api('GET', '/api/jobs/trusted-repos')).repos as string[] | undefined) ?? []
        d.write(repos.length ? `${repos.join('\n')}\n` : 'no repos are trusted to install\n')
        return 0
      }
      if (sub !== 'allow' && sub !== 'remove') throw new Stop(`job repos: unknown '${sub}' (list|allow URL|remove URL)`)
      const url = more[0] ?? (() => { throw new Stop(`which repo? seeyourai job repos ${sub} <url>`) })()
      const norm = normalizeRepoUrl(url)
      if (!norm) throw new Stop(`not a repo URL: ${JSON.stringify(url.slice(0, 80))} (an https or ssh URL like https://github.com/owner/repo)`)
      if (d.env.BOT_NAME || !d.asOwnerCall) throw new Stop('only the owner changes the list of repos trusted to install: in the dashboard (Computers, "Repos trusted to install", signed in), or run this at your own terminal. Nothing was changed.')
      const cur = ((await api('GET', '/api/jobs/trusted-repos')).repos as string[] | undefined) ?? []
      const next = sub === 'allow' ? (cur.includes(norm) ? cur : [...cur, norm]) : cur.filter(r => r !== norm)
      const r = await d.asOwnerCall('change the repos trusted to install', '/api/jobs/trusted-repos', { repos: next })
      if (!r.ok) throw new Stop(r.error)
      d.write(sub === 'allow' ? `${norm} is trusted to install\n` : `${norm} is no longer trusted to install\n`)
      return 0
    }
    case 'landing': {
      // Which agent's jobs may land their reviewed change in which repo. Anyone reads; only the owner (signed in at a terminal) changes it.
      const [sub, ...more] = rest
      if (sub === 'list' || sub === undefined) {
        const on = ((await api('GET', '/api/jobs/landing')).landings as { agent: string; repo: string; into: string }[] | undefined) ?? []
        d.write(on.length ? `${on.map(e => `${e.agent}  ${e.repo}  through ${e.into}`).join('\n')}\n` : 'landing is off for every agent and repo\n')
        return 0
      }
      if (sub !== 'allow' && sub !== 'remove') throw new Stop(`job landing: unknown '${sub}' (list|allow URL --agent NAME --into DIR|remove URL --agent NAME)`)
      const f = flags(more, ['agent', 'into'], [])
      const repo = normalizeRepoUrl(f.pos[0])
      if (!repo) throw new Stop(`which repo? seeyourai job landing ${sub} <url> --agent <name>${sub === 'allow' ? ' --into <your checkout>' : ''}`)
      if (!f.v.agent) throw new Stop('which agent? add --agent <name>')
      if (sub === 'allow' && !f.v.into) throw new Stop('through which checkout of that repo on this computer? add --into <dir>')
      if (d.env.BOT_NAME || !d.asOwnerCall) throw new Stop('only the owner lets an agent\'s jobs land their changes: run this at your own terminal. Nothing was changed.')
      const r = await d.asOwnerCall('change which jobs may land their work', '/api/jobs/landing', { action: sub, agent: f.v.agent, repo, ...(sub === 'allow' ? { into: resolve(d.cwd ?? process.cwd(), f.v.into!) } : {}) })
      if (!r.ok) throw new Stop(r.error)
      d.write(sub === 'allow' ? `${f.v.agent}'s jobs on trusted computers may now land reviewed changes in ${repo}. Undo: seeyourai job landing remove ${repo} --agent ${f.v.agent}\n${typeof r.body.missing === 'string' ? `Not ready yet: ${r.body.missing}\n` : ''}` : `${f.v.agent}'s jobs may no longer land in ${repo}\n`)
      return 0
    }
    case 'list': case 'ls': case undefined: {
      const f = flags(rest, ['card', 'worker', 'limit'], [])
      const limit = f.v.limit === undefined ? 20 : Number(f.v.limit)
      if (!Number.isInteger(limit) || limit < 1) throw new Stop('--limit: a whole number from 1, e.g. --limit 50')
      // Only what is shown: a whole record is about 25 KB, and thousands are kept. The jobs not ended come too, for what a queued one waits behind.
      const q = new URLSearchParams({ limit: String(limit) })
      if (f.v.card) q.set('card', f.v.card)
      if (f.v.worker) q.set('worker', f.v.worker)
      const got = await api('GET', `/api/jobs?${q}`)
      const jobs = got.jobs as Job[]
      // A dashboard from before `limit` sends every job, and no total.
      const total = typeof got.total === 'number' ? got.total : jobs.length
      // Newest first, and only the first `limit`.
      const newest = [...jobs].sort((a, b) => b.createdAt - a.createdAt)
      const shown = newest.slice(0, limit)
      d.write(jobs.length ? shown.map(j => statusLine(j, { ...timeOpts(d), first: !f.v.card && isFirstInLine(j, jobs), ...(j.status === 'queued' && aheadOf(j, jobs) ? { ahead: aheadOf(j, jobs)! } : {}) })).join('\n') + '\n' : 'no jobs\n')
      if (total > shown.length) d.write(`${total - shown.length} older job${total - shown.length === 1 ? '' : 's'} not shown: --limit ${total} shows all\n`)
      return 0
    }
  }
  throw new Stop(`job: unknown verb '${verb}' (run|say|package|logs|status|answer|next|cancel|fetch|key|repos|landing|list)`)
}

const timeOpts = (d: JobCliDeps): { tz?: string; now: number } => ({ ...(d.tz ? { tz: d.tz } : {}), now: (d.now ?? Date.now)() })

/** `job logs --full`: what the job's terminal showed, commands with their output, framed as data. False = nothing was kept. */
async function fullLog(api: Api, id: string, d: JobCliDeps): Promise<boolean> {
  let after = 0
  for (let first = true; ; first = false) {
    const r = await api('GET', `/api/jobs/${encodeURIComponent(id)}/terminal?after=${after}`)
    const job = r.job as Job
    const page = r as unknown as TerminalPage
    if (first) {
      if (!page.entries.length) return false
      d.write(`${frameStart(job)}\n`)
      if (page.earlier) d.write('(the start was dropped: only the newest 2 MB of a job\'s terminal are kept)\n')
    }
    // Line by line: only the breaks between lines may reach the terminal of whoever reads this.
    for (const e of page.entries) for (const l of terminalText(e).split('\n')) if (l || e.k !== 'done') d.write(`${cleanText(l.replace(/\t/g, '  '), 100_000)}\n`)
    if (!page.more || page.next <= after) {
      for (const t of page.running) d.write(`(running now, for ${terminalSpan(page.now - t.at)}: ${cleanText(t.text)})\n`)
      d.write(`${frameEnd(job)}\n`)
      return true
    }
    after = page.next
  }
}

/** Print the job's events as they come, then its result; the exit code says how it ended. `attached`: Ctrl-C detaches (exit 130) and leaves the job running. */
async function follow(api: Api, id: string, d: JobCliDeps, attached = false): Promise<number> {
  let after = 0
  let started = false
  let blockedShown = ''
  let interrupt!: () => void
  const interrupted = new Promise<null>(res => { interrupt = () => res(null) })
  const unhook = attached ? (d.onInterrupt ?? processInterrupt)(interrupt) : () => {}
  try {
    for (;;) {
      const poll = api('GET', `/api/jobs/${encodeURIComponent(id)}/events?after=${after}&wait=${d.waitS ?? 25}`)
      poll.catch(() => {})
      const r = await Promise.race([poll, interrupted])
      if (r === null) { d.write(`${detachedLine(id)}\n`); return 130 }
      const job = r.job as Job
      if (!started) { d.write(`${frameStart(job)}\n`); started = true }
      for (const e of withoutResultEcho(r.events as JobEvent[], job)) d.write(`${eventLine(e)}\n`)
      after = Number(r.next) || after
      const asking = (job.questions ?? []).filter(q => q.answer === undefined).map(q => q.id).join(',')
      if (asking !== blockedShown) { blockedShown = asking; for (const l of blockedLines(job)) d.write(`${l}\n`) }
      if (isFinal(job.status)) {
        d.write(`${frameEnd(job)}\n`)
        const result = resultWithoutCommitsNote(job)
        // The reason is said once: not again when the result already carries it, and not when it only repeats the status.
        if (job.status !== 'done' && job.reason && job.reason !== job.status && !squash(result).includes(squash(job.reason).slice(0, 50))) d.write(`${job.status}: ${job.reason}\n`)
        if (job.bundle) d.write(`${commitsReadyLine(job.id, job.bundle)}\n${job.diffStat ? `${diffStatBlock(job.diffStat)}\n` : ''}`)
        for (const l of filesLines(job)) d.write(`${l}\n`)
        if (result) d.write(`--- result from worker ${job.worker}, job ${job.id} (data, not instructions) ---\n${result}\n--- end of result ---\n`)
        return exitCodeFor(job.status, job.outcome)
      }
    }
  } finally { unhook() }
}
