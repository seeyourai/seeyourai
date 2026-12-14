# Running an agent on Antigravity (experimental)

One agent can run Google's [Antigravity CLI](https://antigravity.google) (`agy`) in its session
instead of Claude Code. It is one line in that agent's `.env`; every other agent is unaffected.

**Experimental.** Web chat and mail reach it and it can answer; much of what the dashboard
shows for a Claude Code agent is not there yet (see [What works](#what-works)). Try it on a test
agent first.

Checked with agy 1.1.19 (2026-12-06) and, end to end on a signed-in account, agy 1.5.25 (2026-12-07).

## Before you start

On the computer that will run the agent, once, in a terminal:

1. Install agy and run `agy` by itself.
2. Sign in with your Google account when it asks. agy uses that account's plan.
3. On the **Terms of Service & Data Use** screen, the box that lets Google collect your
   interactions is **ticked already**. Untick it if you do not want that, then accept.
4. If agy asks about folder trust, choose **Yes, I trust this folder** in the agent's terminal.

When you create an Antigravity agent from your own terminal or a signed-in Owner dashboard, seeyourai trusts only that agent's folder in agy (its `trustedWorkspaces` setting). It never signs in or accepts terms for you.

If agy is waiting for one of these steps, the watchdog types nothing while its prompt shows (a
line typed there would answer it), and the agent's status says what it waits on. Answer it in
its terminal; the agent starts its first turn a few seconds later.

## Turn it on for an agent

In the agent's `.env`:

```sh
BOT_HARNESS=antigravity
```

Then restart the agent (`seeyourai agent restart <name>`). Unset, `claude` or `claude-code` means
Claude Code, as before. Any other value is refused: the agent is not started and the log says
why. `BOT_PROVIDER` (a local model for Claude Code, [OLLAMA.md](OLLAMA.md)) cannot be combined
with it.

With no `BOT_CMD`, the agent runs `agy --dangerously-skip-permissions`: like Claude Code agents,
it does not stop to ask before each tool. Set `BOT_CMD` to change that. Claude Code's auto
mode does not apply to it: Settings → Permissions and the switch to auto mode leave its
`BOT_CMD` as it is.

To pick its model, open the agent's Settings: Model & effort lists the models `agy models`
names on this computer (listing them makes no model call; the list is read again when the page
opens, at most once a minute). Saving writes `--model <id>` into the agent's `BOT_CMD`; it applies
when the agent restarts. The effort is part of each model's name. If agy cannot be run there, the
list holds only the agent's current model.

![An agent's Settings on a phone: Model & effort for researchbot, running on Gemini 4 Hydrogen, with the Model list open on agy's default and four Gemini 4 models.](media/settings-antigravity-model-phone.webp)

## What seeyourai sets up

In the agent's folder, at each start, a workspace plugin that agy loads by itself:

```
.agents/plugins/seeyourai/
  plugin.json
  hooks.json        PreInvocation and Stop hooks: `seeyourai internal agy-hook ...`
  mcp_config.json   the mail and web channel servers, so it can reply
  skills/seeyourai/ the built-in seeyourai skill (how it runs, its board, its canvas)
  .gitignore        the folder holds this computer's paths, so git ignores it
```

The skill is a copy, refreshed at each start, not a link: agy skips a skill whose files are
outside the agent's folder, without a word. The `claude-plan-limits` skill is not copied: it
reads the Claude plan.

agy reads `AGENTS.md` and `GEMINI.md`, never `CLAUDE.md`, and skills from `.agents/skills/`,
never `.claude/skills/`. So for an agent made before those were the default:

- instructions only in `CLAUDE.md`: an `AGENTS.md` link to it is made. Claude Code still reads
  `CLAUDE.md` alone, so the agent runs the same if you switch it back. agy does not follow the
  `@file` imports in `CLAUDE.md`, so at each start the `AGENTS.md` link is replaced by a generated
  `AGENTS.md` with those files filled in (it starts with a "generated, edit CLAUDE.md" line and is
  git-ignored). `CLAUDE.md` is never changed, and a hand-written `AGENTS.md` is left alone.
- skills in a real `.claude/skills/` folder and no `.agents/skills`: `.agents/skills` is made a
  link to it.

An agent made since has `AGENTS.md` and `.agents/skills/` already and gets neither link. Both are
made only when nothing of that name is there, and they are not removed.

agy is started with `AGY_CLI_DISABLE_AUTO_UPDATE=1`, so it does not update itself under a
running agent. Update it by hand, then restart the agent.

The safety and owner-profile rules (the ones Claude Code gets in `.claude/rules/`) reach agy as a block between `seeyourai:rules` markers in `AGENTS.md`, rewritten at each start. In the generated `AGENTS.md` it follows the instructions; in a hand-written one only the text between the markers is ever changed.

## How a message reaches it

agy has no channel notifications, so the mail and web servers write each message to a file
in the agent's `.watchdog/agent-inbox/` instead. agy's own hooks hand them over:

- **Before each model call** (PreInvocation), every waiting message is added as a user
  message, in the same `<channel ...>` envelope a Claude Code agent gets.
- **When it is about to stop** (Stop), a message that arrived meanwhile keeps it going.

A message that arrives while it is idle needs a turn. To start one, the watchdog types one
fixed line into its terminal (`New messages are waiting...`) when the hooks say it is idle and
something waits. It watches the agent inbox and the hooks' state file, so it types the line the
moment a message lands (a 10-second poll is only the fallback); on a test machine the hook
had the message about 0.4 seconds after it was sent. It types the line again only once a hook
shows the last one started a turn, or after 30 seconds. The message itself still comes from
the hook. Handed-over messages move to `agent-inbox/delivered/`.

agy starts its plugin's mail and web servers only on its first turn, so until then no
message even reaches the agent inbox. About 15 seconds after each launch, if no turn has
started, the watchdog types one more fixed line (`Your session has just started...`) that
asks for nothing but the word `ready`. That is one short model call per launch. If agy had
not drawn its input yet and the line was lost, it types it again after 20 seconds, three
times at most.

Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build and Ollama, the ones this computer has (the others are greyed, with why). Picking one lists its models; the warning under the button says what the agent loses, and Switch writes `BOT_HARNESS`, the launch command and the model together, applied at the next restart. What it had before stays in the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

## What works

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

Its own conversation is in agy's folder, `~/.gemini/antigravity-cli/brain/<conversation>/`;
the newest one's path is in `.watchdog/agy-state.json`.

## Local models

agy can talk to any server that speaks the Gemini API, without a Google sign-in: in agy's
`settings.json` set `"modelProvider": "gemini"`, and start it with `GEMINI_API_KEY` and
`GOOGLE_GEMINI_BASE_URL`. Ollama does not speak the Gemini API, so a translator would have to
sit in between; seeyourai does not ship one. agy's prompt is about 10,000 tokens before your
first word, so a local model needs a large context. On such a server, the model name agy
reports is still its own (`gemini-...`), not the local model's.

## Troubleshooting

- **"Working" stays on after you stopped a turn with Esc.** agy runs no Stop hook for an
  interrupted turn, so the hooks last said busy, and a message waits until a turn ends. It
  clears at the next finished turn (type anything in its terminal), or after 30 minutes.
- **Nothing happens on a message.** Look in `.watchdog/agent-inbox/`: a file still there was
  not handed over. Check `.watchdog/agy-state.json`: `idle` with a recent time means the hooks
  run. No file at all means agy never ran a hook: is the folder trusted, and is
  `.agents/plugins/seeyourai/` there?
- **The agent stops at a trust, sign-in or terms screen.** Its status says which. Answer it
  in its terminal (`seeyourai agent attach <name>`), or do the steps in
  [Before you start](#before-you-start) in a terminal and restart the agent.
