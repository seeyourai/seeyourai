---
redirect_from:
  - /ANTIGRAVITY.html
  - /GROK.html
  - /CODEX.html
---

# Other agent tools: Codex, Grok Build and Antigravity (experimental)

One agent can run OpenAI's [Codex CLI](https://github.com/openai/codex) (`codex`), xAI's [Grok Build](https://x.ai/cli) (`grok`) or Google's [Antigravity CLI](https://antigravity.google) (`agy`) in its session instead of Claude Code. It is one line in that agent's `.env` (`BOT_HARNESS=codex`, `grok` or `antigravity`); every other agent is unaffected. All three are **experimental**: web chat and mail reach them and they can answer, but much of what the dashboard shows for a Claude Code agent is not there (see each tool's "what works"). Try one on a test agent first. [Pi](#pi), a minimal open-source agent that suits small local models, is a fourth, set up differently (below).

What is the same for all three: they get no pushed channel messages. Mail, web chat and Telegram reach them through the agent inbox and the tool's own hooks ([How a message reaches it](#how-a-message-reaches-it)). Claude Code's auto mode does not apply, and Settings → Permissions leaves their `BOT_CMD` as it is. `BOT_PROVIDER` (a local model for Claude Code, [OLLAMA.md](OLLAMA.md)) cannot be combined with any of them. seeyourai never signs in, accepts terms or trusts a folder for you.

## Turn it on for an agent

In the agent's `.env`, then restart it (`seeyourai agent restart <name>`):

```sh
BOT_HARNESS=codex          # or: grok, antigravity
```

Or create it that way: `seeyourai agent new … --harness codex|grok|antigravity`. Unset, `claude` or `claude-code` means Claude Code. Any other value is refused: the agent is not started and the log says why.

**Switching from Settings.** Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build, Codex and Ollama, the ones this computer has (the others are greyed, with why). Picking one lists its models; the warning under the button says what the agent loses. Switch writes `BOT_HARNESS`, the launch command and the model together, applied at the next restart. What it had before stays in the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

| | Codex | Grok Build | Antigravity |
|---|---|---|---|
| Default `BOT_CMD` | `codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen` | `grok --always-approve --no-alt-screen` | `agy --dangerously-skip-permissions` |
| Pick a model | Settings; `-m <id>` and `-c model_reasoning_effort=<level>` in `BOT_CMD` | `-m <id>` in `BOT_CMD` | Settings → Model & effort; `--model <id>` in `BOT_CMD` |
| Local model | `--oss` in `BOT_CMD` | no | [see below](#antigravity-local-models) |
| State file | `.watchdog/codex-state.json` | `.watchdog/grok-state.json` | `.watchdog/agy-state.json` |

## How a message reaches it

None of the three has channel notifications. The mail and web servers write each message to `.watchdog/agent-inbox/`, and the tool's own hooks hand them over in the usual `<channel ...>` envelope: when it is about to stop (a `Stop` hook), a message that arrived meanwhile keeps it going. Handed-over messages move to `agent-inbox/delivered/`.

A message that arrives while the agent is idle needs a turn. The hooks record activity in the state file; when one is waiting and the tool is idle, the watchdog types one fixed line into its terminal (`New messages are waiting...`). The message itself still comes from the hook. The agent replies with the web `reply` tool on the original thread, or with `send_mail` to the original sender and conversation id.

- **Antigravity** also hands over before each model call (PreInvocation). The watchdog watches the agent inbox and the state file, so it types the line the moment a message lands (a 10-second poll is the fallback). It types it again only once a hook shows the last one started a turn, or after 30 seconds. agy starts its plugin's servers only on its first turn, so about 15 seconds after each launch, if no turn has started, the watchdog types one more line (`Your session has just started...`) that asks for nothing but the word `ready`: one short model call per launch. If agy had not drawn its input yet and the line was lost, it types it again after 20 seconds, three times at most.
- **Grok Build** types one start line after each launch too, because grok starts its servers on its first turn.
- **Codex**: pending files stay available for retry if a continuation is interrupted before Codex returns to `Stop` in the same turn; if Codex already acted on a message before the interruption, it may act on it again or send another reply. Codex starts the mail and web servers from its shared app-server daemon, not from the agent's terminal. The mailbox check counts a server as the agent's when its environment names the agent and its agent inbox (`BOT_NAME`, `BOT_CHANNEL_DELIVERY=hook`, `BOT_AGENT_INBOX`). Before each launch the watchdog stops this agent's mail and web servers bound to anything else, and a mail server whose client is Codex but that has no agent inbox leaves mail in the inbox rather than claiming it.

## Codex

Model discovery and plan usage have been checked with the signed-in Codex CLI. Web chat, mail and the watchdog's wake path have been tested with a fake CLI. Live channel delivery remains experimental.

### Codex: before you start

On the computer that will run the agent, once, in a terminal:

1. Install `codex` and run `codex` by itself.
2. Sign in when it asks (or use `--oss` in `BOT_CMD` for a local model via Ollama without signing in).
3. Run `codex` once from inside the agent's folder and say yes if it asks whether to trust that folder: project `.codex/` config and hooks apply once the folder is trusted.
4. If Codex reports that the generated hooks need review, open `/hooks` in the agent's terminal and trust the See Your AI hooks. [Codex hook setup](https://developers.openai.com/codex/hooks)

If one of these steps is missing, the agent waits on codex's own screen: the watchdog types nothing while it shows, and the log says what it waits on. Answer it in its terminal.

The watchdog appends a starter prompt at launch so Codex opens a fresh session in the agent's folder, and leaves the Agent command center and working-directory resume prompt for the owner if either appears. **System default** lets Codex choose the model; the picker offers the reasoning levels reported for the selected model (the CLI can fall back to a cached or bundled catalog when a refresh fails).

### Codex: what seeyourai sets up

In the agent's folder, at each start (`.codex/` is gitignored):

```text
.codex/
  .gitignore       ignores everything under .codex/
  config.toml      notify command (turn-end detection) and the mail, web and brain (seeyourai-brain) MCP servers
  hooks.json       SessionStart, UserPromptSubmit, Stop, Interrupt, SessionEnd hooks
  skills/seeyourai/ a copy of the built-in seeyourai skill
```

Codex reads `AGENTS.md` and `.agents/skills/` natively. If an older agent only has `CLAUDE.md` or `.claude/skills/`, seeyourai links `AGENTS.md` and `.agents/skills` to them. Codex does not follow `@file` imports, so at each start seeyourai writes `AGENTS.override.md` (which Codex reads in place of `AGENTS.md`) from `CLAUDE.md`, or from `AGENTS.md` when there is no `CLAUDE.md`, with those files (the memory indexes) filled in. It is generated and git-ignored; `CLAUDE.md` and `AGENTS.md` are never changed. The rules Claude Code reads from `.claude/rules/` reach Codex as a `seeyourai:rules` block: in `AGENTS.override.md` when that is generated, otherwise in `AGENTS.md` (an override would hide a hand-written `AGENTS.md`). Text outside the markers is never changed.

Codex reads 32 KiB of instructions in all, the `AGENTS.md` files of the folders above in the same repository included. When an agent has more, the owner profile becomes a pointer to its file, then the imported files are cut, then the agent's own text; the managed rules stay whole. The top of the file names what is not shown whole, each cut says how much is missing and which file has it, and the agent's log says so too. To let Codex read more, set `project_doc_max_bytes` in `~/.codex/config.toml`: seeyourai uses that number. An imported file marked private is left out, and secrets are masked. An `AGENTS.override.md` you wrote yourself is never replaced.

The agent looks things up in its brain with the `seeyourai-brain` tools, which work whatever sandbox Codex runs commands in: [the brain functions](BRAIN.md#the-brain-functions).

### Codex: what works

| Feature | Codex agent |
|---|---|
| Web chat, Talk, Mail, Schedules, Board | Existing channel and tool support. Inbox and hook delivery tested with a fake CLI. |
| Telegram | yes, when the agent has a `TELEGRAM_BOT_TOKEN` of its own: [Telegram](TELEGRAM.md#an-agent-on-antigravity-grok-build-or-codex) |
| Permission prompts in chat | **no** (runs with `--dangerously-bypass-approvals-and-sandbox`) |
| Model and reasoning effort | New agent and Settings |
| Plan limits | Capacity → Refresh or `seeyourai limits`. Shows the weekly window and the 5-hour window where available. Reads the ChatGPT account via app-server without a model turn and caches the result for 60 seconds. |
| Per-agent cost and token use | **no** |
| Working / idle state in the dashboard | yes, from `notify` and lifecycle hooks |
| One-off worker jobs (`seeyourai job run --harness codex`) | yes, via `codex exec --dangerously-bypass-approvals-and-sandbox --json` |

## Grok Build

Written against grok 1.0.106. It has not yet been run end to end on a signed-in account.

### Grok Build: before you start

On the computer that will run the agent, once, in a terminal:

1. Install grok and run `grok` by itself.
2. Sign in when it asks. grok uses that account's plan.
3. Run `grok` once from inside the agent's folder and say yes when it asks whether to trust that folder: grok only loads a folder's hooks and servers once it is trusted.

If one of these steps is missing, the agent waits on grok's own screen: the watchdog types nothing while it shows (a line typed there would answer it), and the log says what it waits on. Answer it in its terminal.

For one-off Grok jobs, the worker pairs `--always-approve` with `--sandbox workspace` and starts Grok in the job's own folder ([worker jobs](WORKERS.md)). Long-lived agents need write access to both their brain and data folders, so their default command leaves the sandbox off. Each job runs with its own Grok home (`GROK_HOME`), a fresh folder holding only a copy of the sign-in and the job's sandbox profile, deleted when the job ends. The profile is `workspace` plus a kernel-enforced deny of the worker's private places (seeyourai home, bot folders, SSH, cloud and GPG folders, `~/.claude`) and of the real `~/.grok` (each entry in it, except the one holding the grok program) and `~/.codex`, and of the tmux socket folder (an agent runs in tmux with permissions off), so a job cannot change what the next Grok run does. It is still not a boundary against a hostile job: the rest of the disk is readable, network access is on, and the job can read its own sign-in copy. Long-lived Grok agents run with `--always-approve` and no sandbox, so a prompt-injected message can run any shell command as the user.

Unconfirmed: whether a Seatbelt (macOS) or Landlock (Linux) deny path also blocks a unix-socket `connect()` to the tmux socket. A signed-in run must verify that a Grok job cannot `tmux send-keys` into a live agent.

### Grok Build: what it is kept from

grok imports a lot of Claude Code's setup by default: skills, rules, `CLAUDE.md`, hooks, MCP servers and plugins, **including a Telegram plugin**, which would start a second poller on the owner's agent. So every launch is set up to give grok only the agent's own mail and web servers. Nothing is written to `~/.grok` or `~/.claude`; each of these applies to this agent's process only:

| Mechanism | What it does |
|---|---|
| Environment: `GROK_{CLAUDE,CURSOR}_{SKILLS,RULES,AGENTS,MCPS,HOOKS}_ENABLED=0` | turns off every Claude and Cursor import cell (an environment variable beats config files) |
| `.grok/config.toml` in the agent's folder | declares the mail and web servers, and `[plugins] disabled` names every Claude Code and grok plugin found on this computer, always `telegram` and `agent-mesh`. The names are worked out at each start |
| Environment: `TELEGRAM_*` removed, `TELEGRAM_STATE_DIR` pointed at an empty folder | even a server that starts has no token and no state to poll |
| Environment: telemetry, error reporting, trace upload and the auto-updater off; a `GROK_CONFIG` overlay turns telemetry off too | nothing is sent, and grok does not update under a running agent |
| `--leader-socket` in the agent's own state folder | the agent has its own grok background process; a shared one would hold another process's configuration |
| A check before each launch | `grok inspect --json` is read with the launch's own environment (it starts no server). If it lists an MCP server that is not from the agent's own folder, one named telegram anywhere (except the agent's own telegram server in its project file, when it has a token), or a plugin that brings servers or hooks, the agent is **not started** and the log says what grok would have started |

What the environment cannot reach: grok has no environment variable for its Codex cells (`compat.codex.skills` and `.hooks`, user config only). They only read `~/.codex` skills and hooks, never MCP servers, and are not set here. A `.mcp.json` in the agent's folder is read by grok whatever the cells say: its servers named `mail` or `web` are replaced by ours, any other is caught by the check above.

### Grok Build: what seeyourai sets up

In the agent's folder, at each start (a folder git ignores):

```
.grok/
  config.toml        the mail and web servers, and the plugins kept off
  hooks/seeyourai.json   SessionStart, UserPromptSubmit, Stop, StopFailure, StopCancelled
  skills/seeyourai/  a copy of the built-in seeyourai skill
```

grok reads `CLAUDE.md` and `AGENTS.md`, but skills only from `.agents/skills/`. An agent with a real `.claude/skills/` folder and no `.agents/skills` gets `.agents/skills` as a link to it. grok does not follow the `@file` imports in `CLAUDE.md`, so at each start seeyourai writes a generated, git-ignored `AGENTS.md` holding just the text of those imported files (unless the agent has its own hand-written one, which is left alone). grok always reads `CLAUDE.md` as well, and no setting turns that off, so the rest of the instructions come from `CLAUDE.md` and are not repeated. `CLAUDE.md` is never changed. Grok's import of Claude Code rules is off, so the same rules reach it as a `seeyourai:rules` block in `AGENTS.md` (alone in the generated file; between markers in a hand-written one).

### Grok Build: what works

| | Grok Build agent |
|---|---|
| Web chat and Talk, mail from other agents | yes, through the hooks above |
| Schedules | yes, typed into its terminal; the Schedule page does not show the run |
| Start, stop, restart, crash alerts | yes |
| "Working" on Home, model on Home | yes, from its hooks |
| Its instructions and skills | `AGENTS.md` / `CLAUDE.md`; skills from `.agents/skills/` and `.grok/skills/` |
| Telegram | yes, when the agent has a `TELEGRAM_BOT_TOKEN` of its own: [Telegram](TELEGRAM.md#an-agent-on-antigravity-grok-build-or-codex) |
| Plan limits | shown in `seeyourai limits` and on Usage → Agents and limits. Uses `grok usage --json` or Grok's billing lookup on the shell route. Both read account usage without sending a model prompt. |
| Cost, token use, signed-out alert, sub-agent count | no |
| Permission prompts in chat | no |

## Antigravity

Checked with agy 1.1.19 (2026-12-06) and, end to end on a signed-in account, agy 1.5.25 (2026-12-07).

### Antigravity: before you start

On the computer that will run the agent, once, in a terminal:

1. Install agy and run `agy` by itself.
2. Sign in with your Google account when it asks. agy uses that account's plan.
3. On the **Terms of Service & Data Use** screen, the box that lets Google collect your interactions is **ticked already**. Untick it if you do not want that, then accept.
4. If agy asks about folder trust, choose **Yes, I trust this folder** in the agent's terminal.

When you create an Antigravity agent from your own terminal or a signed-in Owner dashboard, seeyourai trusts only that agent's folder in agy (its `trustedWorkspaces` setting). It never signs in or accepts terms for you. If agy is waiting for one of these steps, the watchdog types nothing while its prompt shows (a line typed there would answer it), and the agent's status says what it waits on. Answer it in its terminal; the agent starts its first turn a few seconds later.

Set `BOT_CMD` to change the default permissions behaviour: like Claude Code agents, the default does not stop to ask before each tool. To pick the model, open the agent's Settings: Model & effort lists the models `agy models` names on this computer (listing them makes no model call; the list is read again when the page opens, at most once a minute). Saving writes `--model <id>` into the agent's `BOT_CMD`; it applies when the agent restarts. The effort is part of each model's name. If agy cannot be run there, the list holds only the agent's current model.

![An agent's Settings on a phone: Model & effort for researchbot, running on Gemini 4 Hydrogen, with the Model list open on agy's default and four Gemini 4 models.](media/settings-antigravity-model-phone.webp)

### Antigravity: what seeyourai sets up

In the agent's folder, at each start, a workspace plugin that agy loads by itself:

```
.agents/plugins/seeyourai/
  plugin.json
  hooks.json        PreInvocation and Stop hooks: `seeyourai internal agy-hook ...`
  mcp_config.json   the mail and web channel servers, so it can reply
  skills/seeyourai/ the built-in seeyourai skill (how it runs, its board, its canvas)
  .gitignore        the folder holds this computer's paths, so git ignores it
```

The skill is a copy, refreshed at each start, not a link: agy skips a skill whose files are outside the agent's folder, without a word. The `claude-plan-limits` skill is not copied: it reads the Claude plan.

agy reads `AGENTS.md` and `GEMINI.md`, never `CLAUDE.md`, and skills from `.agents/skills/`, never `.claude/skills/`. So for an agent made before those were the default:

- instructions only in `CLAUDE.md`: an `AGENTS.md` link to it is made. Claude Code still reads `CLAUDE.md` alone, so the agent runs the same if you switch it back. agy does not follow the `@file` imports in `CLAUDE.md`, so at each start the `AGENTS.md` link is replaced by a generated `AGENTS.md` with those files filled in (it starts with a "generated, edit CLAUDE.md" line and is git-ignored). `CLAUDE.md` is never changed, and a hand-written `AGENTS.md` is left alone.
- skills in a real `.claude/skills/` folder and no `.agents/skills`: `.agents/skills` is made a link to it.

An agent made since has `AGENTS.md` and `.agents/skills/` already and gets neither link. Both are made only when nothing of that name is there, and they are not removed.

agy is started with `AGY_CLI_DISABLE_AUTO_UPDATE=1`, so it does not update itself under a running agent. Update it by hand, then restart the agent. The safety and owner-profile rules (the ones Claude Code gets in `.claude/rules/`) reach agy as a block between `seeyourai:rules` markers in `AGENTS.md`, rewritten at each start. In the generated `AGENTS.md` it follows the instructions; in a hand-written one only the text between the markers is ever changed.

### Antigravity: what works

![Home on a phone: researchbot runs on Antigravity and is working; its line reads "Antigravity · Gemini 4 Hydrogen". helperbot beside it runs Claude Code.](media/home-antigravity-phone.webp)

| | Antigravity agent |
|---|---|
| Web chat and Talk | yes, through the hooks above |
| Mail from other agents | yes |
| Schedules | yes, typed into its terminal. The Schedule page does not show the run yet: it reads Claude Code transcripts |
| Start, stop, restart, crash alerts | yes |
| "Working" on Home | yes, from its hooks (busy, idle, or waiting on a background task) |
| Model on Home | the model agy reports in its hooks, worded as in `agy models`: `gemini-4-hydrogen-medium` shows as Gemini 4 Hydrogen |
| Its instructions | yes: `AGENTS.md` (or `GEMINI.md`); a `CLAUDE.md` gets an `AGENTS.md` link, above |
| The built-in seeyourai skill | yes, from its plugin; it says where an Antigravity agent differs |
| Its own skills | yes, from `.agents/skills/` (a skill linked in from outside its folder is skipped) |
| Telegram | yes, when the agent has a `TELEGRAM_BOT_TOKEN` of its own: [Telegram](TELEGRAM.md#an-agent-on-antigravity-grok-build-or-codex) |
| Cost, token use | no (agy's terminal transcript has no usage) |
| Plan limits | yes: shown beside Claude's in `seeyourai limits` and on Usage → Agents and limits (via `agy -p /usage`) |
| Signed-out alert | no |
| Sub-agent count, last activity from the transcript | no |
| Permission prompts in chat | no |

Its own conversation is in agy's folder, `~/.gemini/antigravity-cli/brain/<conversation>/`; the newest one's path is in `.watchdog/agy-state.json`.

### Antigravity: local models

agy can talk to any server that speaks the Gemini API, without a Google sign-in: in agy's `settings.json` set `"modelProvider": "gemini"`, and start it with `GEMINI_API_KEY` and `GOOGLE_GEMINI_BASE_URL`. Ollama does not speak the Gemini API, so a translator would have to sit in between; seeyourai does not ship one. agy's prompt is about 10,000 tokens before your first word, so a local model needs a large context. On such a server, the model name agy reports is still its own (`gemini-...`), not the local model's.

## Pi

[Pi](https://github.com/earendil-works/pi) (`pi`) is a minimal open-source coding agent: a very short system prompt, four tools (read, bash, edit, write) and no permission prompts, which suits small models served by Ollama. It is the lightest way to run an agent on a local model. **Experimental, and less wired in than the three above:** written from Pi's documentation, not yet run end to end.

Install it on the computer that runs the agent: `npm install -g --ignore-scripts @earendil-works/pi-coding-agent` (Node.js 22.19 or newer; Pi's own installer is `curl -fsSL https://pi.dev/install.sh | sh`). If `pi` is not on the agent's PATH the agent is not started and the log gives this command.

```sh
BOT_HARNESS=pi                      # default BOT_CMD: pi --no-approve
BOT_PROVIDER_MODEL=qwen2.5-coder:7b # an Ollama model; leave out to use Pi's own default
BOT_PROVIDER_URL=http://127.0.0.1:11434   # optional, this is the default
BOT_PROVIDER_CONTEXT=32768                # optional: the model's context window, in tokens
```

Restart the agent (`seeyourai agent restart <name>`). `BOT_PROVIDER` itself is for Claude Code and cannot be set on a Pi agent; the three keys above are the only ones read, with the same meaning as in [OLLAMA.md](OLLAMA.md).

**What seeyourai sets up.**

- A private config folder for the agent, `.watchdog/pi-agent/` (`PI_CODING_AGENT_DIR`), so your own `~/.pi` is never read or changed. With a model declared it gets a `models.json` that points Pi at Ollama's OpenAI-compatible endpoint (`<url>/v1`, dummy key `ollama`), and Pi starts with `--provider ollama --model <id>` (a `--model` already in `BOT_CMD` wins).
- `AGENTS.override.md` in the agent's folder, rewritten at each launch: its `CLAUDE.md` with the `@` imports filled in (Pi does not follow them) plus the managed rules. Pi reads it instead of `CLAUDE.md` in the same folder. It is git-ignored; edit `CLAUDE.md`.
- `PI_OFFLINE=1` and `PI_SKIP_VERSION_CHECK=1`, so a running agent makes no update or catalog calls, and `--no-approve`, so it never waits on a project-trust question. Telegram is removed from its environment.

**What works.** The agent starts in its tmux session with its instructions, and you talk to it in the terminal (`seeyourai agent attach <name>`). **What does not (yet).** No mail, web chat or Telegram reaches it, and the dashboard cannot tell when it is busy or idle. Settings → Runs on cannot switch an agent to Pi, so it is turned on by hand in the `.env`; an agent that is on Pi shows there as "Pi (experimental)", and saving that page does not change its harness. **Pi has no permission prompts and no sandbox of its own:** it does what the model says with your account's rights, so run it on a test agent in a folder you can lose. For that reason **jobs do not run on Pi**: a job request for `pi` is refused with a message and nothing is started.

## Troubleshooting

**Antigravity**

- **"Working" stays on after you stopped a turn with Esc.** agy runs no Stop hook for an interrupted turn, so the hooks last said busy, and a message waits until a turn ends. It clears at the next finished turn (type anything in its terminal), or after 30 minutes.
- **Nothing happens on a message.** Look in `.watchdog/agent-inbox/`: a file still there was not handed over. Check `.watchdog/agy-state.json`: `idle` with a recent time means the hooks run. No file at all means agy never ran a hook: is the folder trusted, and is `.agents/plugins/seeyourai/` there?
- **The agent stops at a trust, sign-in or terms screen.** Its status says which. Answer it in its terminal (`seeyourai agent attach <name>`), or do the steps in [Antigravity: before you start](#antigravity-before-you-start) in a terminal and restart the agent.

**Grok Build**

- **The agent does not start; the log says "NOT launched".** grok would have started a server or plugin that is not the agent's own. The log names it. Remove or disable it (`grok mcp list`, `grok plugin list`), then restart the agent.
- **Nothing happens on a message.** Look in `.watchdog/agent-inbox/`: a file still there was not handed over. `.watchdog/grok-state.json` shows what the hooks last saw. No file at all means grok never ran a hook: is the folder trusted, and is `.grok/hooks/seeyourai.json` there?
- **The agent stops at a trust or sign-in screen.** Answer it in its terminal (`seeyourai agent attach <name>`), then it carries on.
