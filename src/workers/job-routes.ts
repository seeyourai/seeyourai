// Jobs on worker computers (docs/WORKERS.md): two families of routes, never mixed.
//
// WORKER routes, /api/worker/*: what an enrolled worker calls, admitted by the gate on its token,
// its signature and its machine (workers/worker-auth.ts), and nothing else is open to it. The
// daemon serves them on the worker port only, over the pinned HTTPS (workers/worker-trust.ts).
//   POST /api/worker/enroll {token, publicKey}                   → {token, name}   (the join token is the credential)
//   GET  /api/worker/next?wait=25                                → 204, or {job: {id, prompt, timeoutSec, jobKey}}
//   POST /api/worker/jobs/<id>/events  (x-job-key) {seq, events} → {cancel}   (also the heartbeat; {stopCommand} when the owner asked to end the running command, {takeOver} while they have taken it over; the batch then says how that stands)
//   POST /api/worker/jobs/<id>/terminal (x-job-key) {seq, sentAt, entries, running}   what its terminal shows (workers/terminal-feed.ts)
//   POST /api/worker/jobs/<id>/finish  (x-job-key) {status, result, exitCode}
//   POST /api/worker/jobs/<id>/tool    (x-job-key) {tool: ask|wait|helper|land|propose|note|link|done, ...}   (workers/job-tools.ts)
//   POST /api/worker/jobs/<id>/pack    (x-job-key, x-commits, x-base)  a running job's commits so far, for its helper (workers/job-helper.ts) or its landing (workers/job-landing.ts)
//   GET  /api/worker/jobs/<id>/start   (x-job-key)   the commits a helper is to review
//   GET  /api/worker/terminal/<session> (websocket, x-terminal-secret)   the worker's one connection for a terminal it was ordered to open
//   GET  /api/worker/jobs/<id>/inbox?after=N&wait=25  (x-job-key)   → {messages, ended}   a live instance's messages (docs/WORKERS.md)
//
// THIS computer's routes, for its own bots (loopback) and its signed-in owner; never a worker
// token, never another computer:
//   POST /api/jobs {on, prompt, card?, bot?, timeoutSec?}  GET /api/jobs[?card=&worker=&agent=&live=1]  GET /api/jobs/<id>
//   GET  /api/jobs/overview?since=<ms>[&agent=&computer=&finished=N]   every job in one capped answer: the Jobs page (workers/job-overview.ts)
//   GET  /api/jobs/<id>/events?after=N&wait=25             POST /api/jobs/<id>/cancel
//   POST /api/jobs/<id>/run-next {bot?}                    a waiting job moves to the front of its computer's line; an agent only among its own jobs
//   GET  /api/jobs/<id>/terminal[?after=N]                 what the job's terminal shows, the newest without `after` (the same reach as its log)
//   POST /api/jobs/<id>/stop-command {command?}            owner session only: end the command running now (its tool call's id), the job goes on
//   POST /api/jobs/<id>/take-over                          owner session only, like the three below: stop the job where it is and drive its session (workers/take-over-record.ts)
//   POST /api/jobs/<id>/take-over-say {text}               one message to it; the worker takes it with its next heartbeat
//   POST /api/jobs/<id>/take-over-stop                     stop what it does with the message
//   POST /api/jobs/<id>/hand-back                          it goes on with its task by itself
//   POST /api/jobs/<id>/answer {text, question?, bot?}     answers a blocked job's question
//   POST /api/jobs/<id>/say {text, bot?, pickUp?, again?}  a message to a running job; to one that has ended, with pickUp, a new job that goes on from it (job-pick-up-start.ts)
//   POST /api/jobs/<id>/fetch {into}                       owner session only: land a repo job's commits as branch job/<id> in that checkout (what `job fetch` does)
//   POST /api/worker/jobs/<id>/bundle (x-job-key, x-commits)  raw git bundle of a repo job's commits, before finish
//   POST /api/worker/jobs/<id>/file?name=<name> (x-job-key)   raw bytes of one file the job brings back, before finish (workers/job-outputs.ts)
//   GET  /api/jobs/<id>/files/<name>[?download=1]           a file a job brought back: pictures and videos as themselves, everything else as a download
//   GET  /api/workers   and, for the owner's full signed-in session only (a bot, this machine's
//   programs and a limited device must not grant trust):
//   POST /api/workers/invite {name} → {link, command, expiresAt}
//   POST /api/workers/<name>/slots {slots}                  how many jobs a worker runs at once (owner only, 1-10)
//   POST /api/workers/<name>/slots-ask {agent, said, …}    an agent, on its owner's words; <name> may be this-computer or cloud.<account> (workers/slots-ask.ts)
//   POST /api/workers/slots-asked/<id>/undo                 the owner's session only: put back what that changed
//   POST /api/workers/<name>/auto-route {enabled}            may jobs nobody placed go there; <name> may be this-computer (owner only)
//   GET  /api/workers/cloud-sign-ins                        the Claude sign-ins of this computer, the owner only (workers/cloud/routes.ts)
//   POST /api/workers/cloud.<account>/(routine|settings|repo|cleared|remove)   a Claude cloud account, the owner's changes (workers/cloud/routes.ts)
//   POST /api/workers/<name>/cancel-invite                 POST /api/workers/<name>/revoke
//   POST /api/workers/<name>/approve {nodeId}              a computer on another person's Tailscale account may join as <name> (workers/worker-approvals.ts)
//   POST /api/workers/<name>/decline {nodeId}              ...or may not: its request and the invite go
//   POST /api/workers/<name>/terminal {cols, rows, open?} → {session}   the owner's shell there, or its Steward's session (open: 'steward'), asked for a fresh sign-in each time (workers/terminal-door.ts); its bytes: /ws/worker-terminal/<name>
//   POST /api/workers/<name>/terminal/end                  end the one that is open
//   GET|POST /api/workers/auto-update {enabled}           do enrolled workers follow this computer's release (workers/worker-auto-update.ts)
// On a computer that is (or becomes) a worker, the owner's session only:
//   POST /api/worker-service/join {link}                   (the link from the primary's Add worker)
//   POST /api/worker-service/terminal-end                  end the terminal its primary's owner has open here

import { no } from '../lib/core/refusal.ts'
import type { RouteCtx } from '../access/index.ts'
import { isWorkerPath } from './enrolled.ts'
import { callerInstance, callerIsJob, isOwnAddress, type CloneCaller } from './job-caller.ts'
import { isBrainChangePath } from '../brain-care/index.ts'
import { JobRouteOpts } from './job-route-kit.ts'
import { workerSide } from './job-routes-worker.ts'
import { primarySide } from './job-routes-owner.ts'

export async function jobRoutes(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (isWorkerPath(p)) return (await workerSide(req, url, ctx, o)) ?? no('not found', 404)
  // A worker token is good for its own routes only.
  if (ctx.via === 'worker' || ctx.access === 'worker') return no('a worker may only call /api/worker/*', 403)
  if (p === '/api/jobs' || p.startsWith('/api/jobs/') || isBrainChangePath(p) || p === '/api/local-jobs' || p === '/api/workers' || p.startsWith('/api/workers/') || p === '/api/worker-service' || p.startsWith('/api/worker-service/')) {
    // A job never starts a job, nor manages workers: refused by the calling PROCESS, which a job cannot leave out like a header.
    // Whatever `via` says (loopback, or the network alone when sign-in is off), a caller on one of this machine's own
    // addresses is traced while a local job runs, and one that cannot be traced is refused too. Writes only: reads and long polls are not traced.
    // A signed-in browser session is not a job (a job holds no session cookie), so the owner's dashboard over HTTPS or
    // Tailscale Serve, which arrive from 127.0.0.1 with an untraceable peer, is never refused while a job runs.
    let clone: CloneCaller | undefined
    if (req.method !== 'GET' && req.method !== 'HEAD' && ctx.via !== 'session' && (ctx.via === 'loopback' || isOwnAddress(ctx.peerIp))) {
      const job = await (o.fromJob ?? (r => callerIsJob(r, o.seeyouraiHome)))(req)
      // A fake fromInstance (tests) answers yes/no without naming the clone: yes is refused like an untraceable caller.
      const instance = job ? 'no' : o.fromInstance && !o.instanceCaller ? ((await o.fromInstance(req)) ? 'unknown' : 'no') : await callerInstance(req, o.seeyouraiHome, { ...(o.log ? { log: o.log } : {}), ...o.instanceCaller })
      const cloneMayCall = req.method === 'POST' && (p === '/api/jobs' || p === '/api/jobs/placement')
      if (job || instance === 'unknown' || (instance !== 'no' && !cloneMayCall)) {
        ;(o.log ?? ((l: string) => console.error(l)))(`daemon: jobs: refused ${req.method} ${p} from a job, clone or untraceable caller`)
        return no('jobs and untraceable callers cannot start jobs or manage workers. A traced copy may only start a one-shot job', 403, { reason: 'from-job' })
      }
      if (instance !== 'no') clone = instance
    }
    return primarySide(req, url, ctx, o, clone)
  }
  return null
}
