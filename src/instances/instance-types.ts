// The shapes the instance service is built from and speaks: its tmux, its jobs, its dependencies, what it offers.

import type { BrainLookup, Instance, InstanceTool, JobMail, JobService, Placement } from '../workers/index.ts'
import { type ContextSpec } from './recent-chat-read.ts'
import type { AiSetup } from '../ai-setup/view.ts'
import { type Git } from '../brain/brain-changes.ts'
import type { InterruptResult } from '../screen/index.ts'
import { type CloneActivity, type EventsTail } from './clone-activity.ts'
import type { AssistantTurn } from '../lib/claude/assistant-turn.ts'

/** The few tmux calls an instance needs; tests pass a fake or point the real ones at a private socket. */
export interface InstanceTmux {
  has(session: string): Promise<boolean>
  start(session: string, o: { cwd: string; command: string[] }): Promise<boolean>
  kill(session: string): Promise<boolean>
  /** Type a message into the pane and press Enter. */
  type(session: string, text: string): Promise<boolean>
  /** True when the pane is at an idle prompt (not working, not in a dialog), so typing cannot answer anything. Missing = free. */
  free?(session: string, tool?: string): Promise<boolean>
  /** The pane's text, for the stall watchdog (instances/stall-watchdog.ts); null = it cannot be read. Missing = no watchdog. */
  capture?(session: string): Promise<string | null>
  /** The pane's text with some scrollback, for the dashboard's read-only terminal view; null = it cannot be read. Read only: nothing is sent to the pane. */
  pane?(session: string): Promise<string | null>
  /** Press Escape in the pane (the owner's Interrupt). Missing = interrupting is not possible. */
  escape?(session: string): Promise<boolean>
  /** What unsent text sits in the pane's input box (whitespace collapsed), or null when none does (empty or placeholder box, a turn, a dialog). Read only: it presses nothing. Missing = cannot tell. */
  draft?(session: string, tool?: string): Promise<string | null>
}

/** What an instance on a worker computer needs of the job service: its job is the carrier (sandbox, package, tools, events, change queue). */
export type InstanceJobs = Pick<JobService, 'create' | 'get' | 'cancel' | 'events' | 'message' | 'list' | 'pruneEvents'> & Partial<Pick<JobService, 'whyWaiting'>>

export interface InstanceDeps {
  home: string
  /** The job service, for an instance that runs on a worker (`start --on`). Absent = instances run on this computer only. */
  jobs?: InstanceJobs
  botsDir?: string
  now?: () => number
  newId?: () => string
  /** The agent's folder and BOT_CMD; null = no such agent. */
  botInfo?: (agent: string) => Promise<{ dir: string; botCmd?: string; restricted?: boolean; declared?: Record<string, string> } | null>
  /** The brain's HEAD at a folder ('unknown' outside git). */
  brainHead?: (dir: string) => Promise<string>
  tmux?: InstanceTmux
  /** Why a worker computer cannot take a clone now (it is not connected), or null when it can (default: this computer's worker list and what it last heard). */
  workerAway?: (worker: string) => Promise<string | null>
  mail?: JobMail
  claudeBin?: string
  /** The program of each other tool (default: found on PATH); tests name fakes. */
  bins?: Partial<Record<Exclude<InstanceTool, 'claude'>, string>>
  /** Which tool and model a tier means on this computer now (default: the tier routes, this computer's installed, signed-in tools with credit left). */
  pickTier?: (tier: string, harness?: InstanceTool, /** The Claude account it must run on (a restart); absent = the chosen one. */ account?: string) => Promise<Placement>
  /** This computer's tools and their meters, for the default pickTier. */
  readAiSetup?: () => Promise<AiSetup>
  /** The launching process's environment, of which a copy gets an allowlist (default process.env). */
  env?: Record<string, string | undefined>
  /** How to run `seeyourai internal job-tools` (default: this program). */
  selfRun?: readonly string[]
  /** Seconds `wait` may block on one call (default 25; tests 0). */
  waitS?: number
  /** Runs a function one at a time with the job service's own work (its `exclusive`). */
  exclusive?: <T>(fn: () => Promise<T>) => Promise<T>
  /** Looks in the agent's brain for its clone here (brain-api/lookup.ts); absent = a clone cannot look anything up. */
  lookUp?: BrainLookup
  /** Git for the brain-change notices (tests inject one). */
  git?: Git
  /** How long a clone may sit at an idle prompt with no turn before its kickoff is typed (default 90 s), and between tries (30 s). */
  firstTurnMs?: number
  firstTurnRetryMs?: number
  /** How long a clone's pane may wait on a prompt before it fails (default STALL_GRACE_MS). */
  stallGraceMs?: number
  /** Reads a clone job's events file for its liveness (tests inject one): its change time and the kind of its newest event. */
  eventsTail?: (path: string) => Promise<EventsTail | null>
  /** A local clone's newest assistant turn, from its own session transcript (tests inject one); null = unknown. */
  turnOf?: (cwd: string, sessionId: string) => AssistantTurn | null
  /** When the plan window a failed turn hit resets (ms); null = not known (default: this computer's plan meter). */
  planReset?: (failedAt: string) => Promise<number | null>
  /** The version of this program, recorded on each clone as `startedOn` (default: the build's own). */
  version?: () => string
  log?: (line: string) => void
}

export interface InstanceService {
  start(o: { agent: string; task: string; title?: string; forkSession?: string; /** Kind of work (lib/bot/work-kind.ts). */ kind?: string; tool?: string; tier?: string; runner?: string; on?: string; repo?: string; ref?: string; outside?: string; context?: ContextSpec; /** A person typed the task, signed in (the route's session says so, never the text). Without it, a task or title that looks like it holds a secret is refused. */ typed?: boolean; /** 5-15 lines for the package's state.md; left out, the agent's newest handoff note. */ state?: string }): Promise<{ ok: true; instance: Instance; command: string[] } | { ok: false; error: string }>
  /** The tool a start with these arguments would run on (the named tool, the tier's route, or the agent's own); null = it cannot be told. For the route's fresh-proof check. */
  toolFor?(o: { agent: string; tool?: string; tier?: string }): Promise<InstanceTool | null>
  list(o?: { agent?: string; all?: boolean; recent?: boolean }): Promise<Instance[]>
  get(id: string): Promise<Instance | null>
  end(id: string, o?: { reason?: string; by?: string; /** The clone already called done (its job is done): its card is left for the agent. */ done?: boolean; /** The owner closed it (dashboard or CLI): a clone that never called done tells its agent. */ owner?: boolean }): Promise<{ ok: true; instance: Instance } | { ok: false; error: string; status: number }>
  /** Type a person's message into the instance's pane. False = it is not running. `files` (an instance on a worker only) go with the message to the worker, which saves them in the job's folder and tells the clone where; for a local instance the text itself already names the saved files. Throws SecretTextError for text that looks like it holds a secret, unless `typed`: a person typed it in the dashboard, signed in (the route's session says so, never the text). */
  say(id: string, from: string, text: string, files?: { name: string; type: string; bytes: Uint8Array }[], o?: { typed?: boolean }): Promise<boolean>
  /** A note from the system about this instance: in its thread, on its card, and typed to it. False = it is not running. */
  announce(id: string, text: string): Promise<boolean>
  /** The running instance of this id, for the route's checks. */
  get(id: string): Promise<Instance | null>
  /**
   * The owner's Wake: deliver what is held for a clone now. A free pane (empty box, or only a grey placeholder or suggestion) gets the held text.
   * A busy pane, a dialog, or text in its box that is not ours is never typed into and no key is pressed: the text stays queued.
   * `delivered` = nothing is left waiting. A clone on a worker cannot be woken from here.
   */
  wake(id: string): Promise<{ ok: true; delivered: boolean; detail?: string } | { ok: false; status: number; error: string }>
  /** A running clone's pane, read only (the dashboard's Terminal tab). Refuses an unknown, ended or remote clone, or one whose session is gone. */
  pane(id: string): Promise<{ ok: true; text: string; session: string; /** A clone on a worker has no pane: the text is the feed of what it reported. */ kind?: 'activity'; state?: 'working' | 'idle' | 'unknown' } | { ok: false; status: number; error: string }>
  /** A running clone's liveness for the owner's dashboard: working, waiting for an answer, last activity. Cached ~3 s per clone; never reads an ended clone. Fields it cannot know are absent. */
  activity(i: Instance): Promise<CloneActivity>
  /** Stop a running local clone's current turn right now (Escape), only while it is working. `ok: false` carries the state (`not working`, `not supported`, `not running`, …); `status` 404 = no such clone. */
  interrupt(id: string): Promise<(InterruptResult & { agent: string }) | { ok: false; state: 'unknown'; detail: string; status: number }>
  /** The version of this program now (what a clone's `startedOn` is compared with). */
  version(): string
  /** End a clone and start a new one with the same task, title and card, forked from its Claude session when that is known. */
  restart(id: string, o?: { by?: string }): Promise<{ ok: true; instance: Instance; forked: boolean } | { ok: false; error: string; status: number }>
  /** An ended clone's Continue: a NEW clone on the same computer with the same agent, task, card, kind and repo, seeded with its chat (the session itself is gone). */
  continue(id: string, o?: { by?: string; /** Set when an agent, not the owner, asks: its proposals are held, as for any clone an agent starts. */ outside?: string }): Promise<{ ok: true; instance: Instance } | { ok: false; error: string; status: number }>
  /** Rename a running clone: only its display title changes (id, session, address, thread and card stay). */
  rename(id: string, title: unknown, o?: { by?: string }): Promise<{ ok: true; instance: Instance } | { ok: false; error: string; status: number }>
  /** Serve tool calls, hand over mail, end what is gone. Called by the daemon every half second. */
  tick(): Promise<void>
}

export interface StartArgs { agent: string; task: string; title?: string; forkSession?: string; /** With forkSession: the id of the Claude account that session is on. */ account?: string; /** A restart keeps the card of the clone it replaces. */ card?: { id: string; bot: string }; restartOf?: string; /** An ended clone this one continues, and the seed text it reads (instances/clone-continue.ts). */ continueOf?: string; seed?: string; /** The id for the new clone (a restart names it first, so the old record can say it). */ id?: string; /** The kind of work (lib/bot/work-kind.ts): `--kind`, or the kind of the card a restart keeps. */ kind?: string; tool?: string; tier?: string; runner?: string; on?: string; /** A checkout to work in (a worker only): validated like `job run --repo`. */ repo?: string; ref?: string; outside?: string; /** As in `start`: a person typed the task, signed in. */ typed?: boolean; /** The owner asked for this clone, on a card that may carry their stop mark: lift it. */ resume?: boolean; /** Start with the recent chat of a thread (recent-chat-read.ts). */ context?: ContextSpec; state?: string }
