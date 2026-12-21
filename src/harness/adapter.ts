// The one interface every AI program (Claude Code, Codex, Grok, ...) implements. A caller asks the agent's program a question; it never
// tests which program it is (docs/design/harness-interface.md lists the questions).
//
// Each program is a folder here: about.ts (its facts: pure data, also for the dashboard page), program.ts (what its files, hooks and
// screen look like), run.ts (one launch), and index.ts, which is the implementation. ./shared is what several of them use; no program
// uses another's folder (tests/layers.test.ts). To add one: write its folder, add it to ./programs.ts, ./run.ts, ./which.ts and
// HARNESS_KINDS; tests/harness-door.test.ts then asks it every question.

import type { HarnessKind } from '../lib/core/harness-kinds.ts'
import type { PreflightItem } from './preflight-types.ts'
import type { ModelList } from './shared/model-choices.ts'

/** What a program does not do for an agent that Claude Code does (docs/AGENT-TOOLS.md, "what works"). */
export interface Lack { key: string; text: string }

/** A program's name in a job, a copy's --tool and a worker's list of programs. */
export type JobTool = 'claude' | 'antigravity' | 'grok' | 'codex'

/** Its entry in the Runs on list and a new agent's form, in the page's words. */
export interface HarnessPage {
  /** Its name in the Runs on list: "Agent SDK", "Pi (experimental)". */
  name: string
  /** The name in "Asking … which models it has" before the list says it (Antigravity's command, `agy`). */
  asked: string
  /** The model panel's title. */
  title: string
  /** The model list's "no model" entry; null when it has none (a model must be named, or it is set elsewhere). */
  noModel: string | null
  /** How an agent gets onto it: picked from the list, once an API key is saved, or by hand in the .env (shown only when on it). */
  joins: 'switch' | 'key' | 'by-hand'
  /** A new agent can be made on it: plainly, or with a model (and effort) chosen in the form. null: not from the form. */
  newAgent: 'plain' | 'with-model' | null
  /** Its effort: a launch flag shown as a row, a choice beside each model, part of each model id, or nothing seeyourai sets. */
  effort: 'flag' | 'choice' | 'in-model' | null
  /** Said after the model chooser's note (starts with a space), or ''. */
  modelNote: string
  /** The word a run's label starts with; null = the model's own provider (Claude). */
  runLabel: string | null
  /** How its model ids read: Claude's have friendly names, Antigravity's carry the effort ("gemini-x-high"), the others are shown as they are. */
  modelIds: 'friendly' | 'with-effort' | 'plain'
  /** The model panel lists its models; false when its model is set in a setting of its own (the Agent SDK's). */
  modelList: boolean
  /** Said in the launch command editor instead of Claude Code's flags, when its launch command is not edited there. */
  cmdNote?: string
  /** How it is reached when its hooks hand messages over (`messages: 'hooks'`): the Settings page's words, and the element's test id. */
  reach?: { id: string; text: string }
  /** Said before an agent is made on it, for the owner to agree to (when `newAgent`). */
  consent?: string
  /** Where a new agent's channel servers are written, in its folder. */
  channelsFile: string
  /** How to install it, when it is set by hand. */
  install?: string
  /** What moving an agent onto it stops. */
  lacks: readonly Lack[]
}

/** The light part of a program: facts, no files read. The dashboard page reads these through ./view.ts. */
export interface Harness {
  kind: HarnessKind
  /** The tool's own name, for people: "Claude Code", "Antigravity". */
  label: string
  /** Other names BOT_HARNESS may give it. */
  aliases: readonly string[]
  /** BOT_CMD when the declaration has none. */
  defaultCmd: string
  /** Another program whose launch command (BOT_CMD) it keeps and never runs, so a switch between the two keeps it as it is and
   *  lists that fold it into the other; null: BOT_CMD is its own. */
  sharesCmdWith: HarnessKind | null
  /** Its command on PATH (`agy`); null when seeyourai runs it itself, so there is no program to look for and no terminal. */
  bin: string | null
  /** Its name for jobs and copies; null when a copy of the agent runs Claude Code instead. */
  jobName: JobTool | null
  /** The flags that name its model in a launch command; the first is the one seeyourai writes. */
  modelFlags: readonly ('--model' | '-m')[]
  /** What it reads of the agent's brain at start. */
  reads: {
    /** Its own instructions file. */
    instructions: 'CLAUDE.md' | 'AGENTS.md'
    /** It loads skills the way Claude Code does: .claude/skills, the user's ~/.claude skills and the plugins'. */
    claudeSkills: boolean
    /** The skill folders it loads, in its order, relative to the agent's folder. */
    skills: readonly string[]
    /** It follows CLAUDE.md's @imports itself; else seeyourai writes a copy with them filled in. */
    imports: boolean
    /** It loads .claude/rules itself, so the managed block must not also be in AGENTS.md. */
    rules: boolean
    /** It loads the AGENTS.md seeyourai writes with CLAUDE.md's imports filled in. */
    filled: boolean
  }
  /** Its screen has Claude Code's input box, which seeyourai reads before it types (a draft, a question, free) and sends slash commands to. */
  drawsInputBox: boolean
  /** How messages reach it: MCP channels named in its launch command, seeyourai's own runner, hooks that read the agent inbox, or none. */
  messages: 'channels' | 'runner' | 'hooks' | 'none'
  /** seeyourai adds Claude Code's settings to its launch: install defaults, a local model (BOT_PROVIDER), API-key billing, the memory
   *  inbox, the context window, connectors, the permission mode, and approving its own MCP servers. */
  takesClaudeSettings: boolean
  /** Which of its plan's usage windows (by their group label) count for a job's model: every one, those whose label names a word, or
   *  those naming the model's family (opus, sonnet…). null: it shows no plan windows. */
  usageWindows: { counts: 'every' } | { counts: 'named'; word: string } | { counts: 'model-family' } | null
  /** Who pays: the owner's Claude plan (signed in with `claude`), the agent's own API key, or the program's own account. */
  account: 'claude-plan' | 'api-key' | 'own'
  /** It writes Claude Code's transcript, where seeyourai reads its history, model and context. */
  writesClaudeTranscript: boolean
  /** It asks whether to trust the agent's folder, and seeyourai can answer for the owner: by writing its own settings ('config'), or on its
   *  screen from the owner's grant ('screen'). `whenMade`: a new agent's form offers it. null: it never asks, or nothing answers it. */
  trust: { how: 'config' | 'screen'; whenMade: boolean } | null
  /** Its stock launch command (defaultCmd) skips approvals, so moving an agent onto it turns permission checks off. */
  stockSkipsApprovals: boolean
  /** Its permissions are its own launch flags: what the permissions page says instead of changing them; null = seeyourai sets them. */
  ownPermissions: string | null
  page: HarnessPage
}

/** What a trust check reads: each part replaceable, so a test needs no real home folder. */
export interface TrustReader {
  /** The user's home folder: where the programs keep their settings. */
  userHome: string
  /** A file's text, or null when it is not there. */
  read: (path: string) => string | null
  /** The folder as the program sees it (links followed), or the same path when it cannot be resolved. */
  real: (path: string) => string
  /** The top folder of the git repository around `dir`, or null. */
  repoRoot: (dir: string) => string | null
}

/** What the program last said about itself. */
export interface HarnessStatus {
  working: boolean
  model?: string
  /** When it said the model (epoch ms). */
  at?: number
}

export interface HarnessAdapter extends Harness {
  /** Its settings in the session's environment. */
  env(env: Record<string, string>, stateDir: string): void
  /** The channels seeyourai gives it itself. Absent: its launch command names them. */
  channels?: { names: readonly string[]; /** Telegram can be one of them, through its hooks. */ telegram: boolean }
  /** Busy or idle and its model, as its hooks or runner wrote them. Absent: only its screen and transcript say. */
  status?(stateDir: string, now?: number): HarnessStatus
  /** A question its screen is stuck on (sign-in, terms, trust), or null. Absent: its screen is not read this way. */
  screen?(pane: string | null | undefined): { kind: 'trust' | 'login' | 'first-run' | 'prompt'; says: string } | null
  /** The model its launch command names, and the command with another one ('' = the program's own default). `setting`: the
   *  declaration key that holds its model instead, when its launch command is not where it is set. */
  model: { of(cmd: string): string | null; with(cmd: string, model: string): string; setting?: string }
  /** The models it may use, as a list to choose from. `fresh`: asked anew whenever a switch or a new agent's form offers them.
   *  Absent: nothing to choose from here. */
  models?: { list(refresh: boolean): Promise<ModelList>; fresh: boolean }
  /** Its folder trust, when `trust` says it can be answered. */
  folderTrust?: {
    /** The switch checklist's line on whether it trusts `dir` already (`label` is its name in the list). */
    check(dir: string, label: string, d: TrustReader): PreflightItem
    /** Trust the folder now, as the owner asked. `stateDir` is the agent's state under the seeyourai home. */
    grant(o: { userHome: string; dir: string; stateDir: string; now: number }): Promise<void>
  }
  /** One job of it, run by a worker, and a copy of the agent on it (workers/). Absent: its jobs and copies run Claude Code. */
  job?: {
    /** One job's command line and environment. `env` is the common job environment, without Claude's sign-in; `home` is the job's own
     *  home and sandbox profile, for a program whose jobs get one (Grok Build: workers/grok-home.ts). */
    command(o: { bin: string; prompt: string; model?: string; env: Record<string, string>; home?: { home: string; profile: string } }): { args: string[]; env: Record<string, string> }
    /** What a copy of the agent on it gets in its environment, on top of the common one. */
    copyEnv: Record<string, string>
  }
  /** How hard it thinks. `with` is absent when the launch command does not set it; `valid` when any level is taken. */
  effort?: { of(cmd: string): { level: string; source: string }; with?(cmd: string, effort: string): string; valid?(level: unknown): level is string }
}
