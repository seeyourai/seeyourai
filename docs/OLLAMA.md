# Running an agent on Ollama

One agent can run Claude Code on a local model served by
[Ollama](https://ollama.com) (which speaks the Anthropic API) instead of on your
Claude login. It is a declaration in that agent's `.env`; every other agent is
unaffected.

**Experimental.** Small models often fail at tools: they forget them, call them
wrongly, or call them over and over. Try an agent on harmless work first.

Checked with Claude Code 2.1.333, Ollama 0.40.19, 2026-12-01.

## Set it up on the dashboard

**Set up this machine** (`/setup`, from the welcome on the Agents page) does all of it, as does `seeyourai setup`
in a terminal:

- Ollama must be [installed](https://ollama.com/download) and running; nothing here
  installs or starts it. The page asks the default address, `http://127.0.0.1:11434`.
- It offers the models that are there, and `qwen3.5:2b` (2.7 GB download). Another name
  can be typed. The download goes through Ollama, shows its progress, and can be stopped;
  Ollama keeps what arrived. It is refused when the disk has too little room.
  Cloud models (they run on Ollama's servers) are not offered.
- If the model's `num_ctx` is under 32768 (or unset), a copy with 32768 is made under a
  free name, such as `qwen3.5-2b-32k`. The copy shares the files. No model is changed or
  replaced, and a copy made before is used again.
- A model under 4 GB starts with text replies and thinking off, a larger one with
  `fallback`. Both can be changed under Advanced. Remote Control is off.
- No model is loaded until the agent starts. The page warns when little memory is free or
  other agents run: a model that does not fit slows the whole machine, or worse.

A 2B model's first answer can take minutes.

## Set it up by hand

1. **Get a model that can use tools, with a big enough context.** If you
   have no idea where to start on a small machine, try Qwen3.5 2B with text replies (below); whether it can read pictures is unproven.
   Ollama's default context is 4096 tokens, and Claude Code's
   own prompt is larger than that, so the model would silently see only a piece of it.

   ```
   FROM <model>
   PARAMETER num_ctx 32768
   ```

   ```bash
   ollama pull <model>
   ollama create my-model-32k -f Modelfile
   ```

   Context costs memory on top of the weights, and the model stays loaded between
   turns. Check `ollama ps` after the first message, and leave room for the agents
   already running on the machine. 32768 is a practical minimum.

2. **Create the agent**:

   ```bash
   seeyourai agent add mybot --dir ~/bots/mybot --provider ollama
   ```

   It lists the models Ollama has and asks which, takes the context from the model's
   `num_ctx`, and asks how the agent should answer (below). Without a terminal, say it
   all: `--model NAME [--context N] [--ollama-url URL] [--replies tool|fallback|text]`
   (without `--replies`: `fallback`). It writes the `.env` and adds the web channel to the
   agent's `.mcp.json`, so the agent is ready to run. With `--repo` it clones first. It checks what a launch checks, and if the
   agent would not work it says why and creates nothing.

3. `seeyourai agent run mybot`, then talk to it from the dashboard's Talk tab.

`seeyourai agent new --provider ollama` does the same and starts the agent, `--no-thinking`
included. To switch one that exists: its page (below), or `seeyourai agent provider mybot ollama
--model NAME [--context N] [--fix-cmd]` and `seeyourai agent provider mybot claude`, then a restart.
`seeyourai agent provider mybot models` lists what it could use.

Claude Code loads MCP tools on demand. If the model never finds `reply`, start
`BOT_CMD` with `ENABLE_TOOL_SEARCH=false claude …` to put every tool in the prompt
(a longer prompt), and trim the built-in ones with `--tools`.

**Thinking off (optional).** A small model can spend minutes thinking about one
message. Setup, New agent and `new --no-thinking` can turn it off. By hand, start `BOT_CMD` like this:

```bash
BOT_CMD='CLAUDE_CODE_EXTRA_BODY={\"thinking\":{\"type\":\"disabled\"}} claude --strict-mcp-config …'
```

Keep the backslashes: without them the shell drops the quotes, and it silently does
nothing. A 2B model then wrote no thinking at all and answered in 1 to 6 seconds.

## What it declares

In `~/.seeyourai/bots/<name>.env`:

```bash
BOT_DIR=/path/to/the/bot
BOT_PROVIDER=ollama
BOT_PROVIDER_MODEL=my-model-32k
BOT_PROVIDER_CONTEXT=32768
BOT_CMD='claude --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react "Read(//<SEEYOURAI_HOME without its first slash>/channels/<name>/web/attachments/**)"'
```

| key | |
| --- | --- |
| `BOT_PROVIDER` | `ollama`. Absent: an ordinary agent. |
| `BOT_PROVIDER_MODEL` | Required. Used for every model tier. |
| `BOT_PROVIDER_CONTEXT` | The model's `num_ctx`. Without it Claude Code assumes 1M and never compacts in time. |
| `BOT_PROVIDER_URL` | Default `http://127.0.0.1:11434`. |
| `BOT_CLAUDE_CONFIG_DIR` | Default `<SEEYOURAI_HOME>/providers/<name>/claude`. Never your own `~/.claude`. |
| `BOT_PROVIDER_ALLOW_BYPASS` | `1` allows `--dangerously-skip-permissions` and auto mode in `BOT_CMD`. |
| `BOT_PROVIDER_REPLY_FALLBACK` | `1` posts a turn's final text when the model answered without `reply` (below); `0` turns that off. Without the line it is on. |
| `BOT_TURN_LOOKS_RUNNING_MS` | How long a turn that only looks running is watched before it counts as over (below), in ms. Default 1800000 (30 min); 300000 (5 min) to 86400000 (24 h). Read at launch. |

In the agent folder's `.mcp.json`:

```json
{ "mcpServers": { "web": { "command": "bun", "args": ["<harness>/channels/web/server.ts"] } } }
```

`--strict-mcp-config --mcp-config .mcp.json` skips the "New MCP server found"
dialog a fresh config dir would stop at. `--allowedTools` lets it reply without
a permission prompt per message, and read the pictures and files sent in chat, which
lie outside its folder (`add` and the agent's page write that rule for you, unless the
path has a space or quote in it; `--add-dir` instead stops at a trust dialog). Leave out `--channels` and
`--dangerously-load-development-channels`: they do nothing here.

## Change it on the agent's page

Config → **Runs on** switches an agent between Claude and Ollama. For Ollama it lists
the models installed at `BOT_PROVIDER_URL` (or the default address; nothing else is
ever asked), fills in the context from the model's `num_ctx`, warns when that is
missing or under 32768, and asks how the agent should answer (preselected: `fallback`,
unless the agent says otherwise).

- A model that has no `num_ctx` keeps the context that was there; only emptying the
  field takes `BOT_PROVIDER_CONTEXT` out. That key tells Claude Code the size; Ollama
  takes it from the model, so such a model still runs on Ollama's default.
- It saves what a launch would accept, all keys together, and otherwise says why
  not and writes nothing. Other lines and comments stay.
- It takes effect when you restart the agent from the dashboard or with
  `seeyourai agent restart <name>`. The watchdog re-reads the agent's env file before
  each launch, so ending the agent's own session or a relaunch after a crash picks up a changed `BOT_CMD`. Until then the harness goes on typing only
  at its input box, also after a switch to Claude.
- It does not touch `.mcp.json`. `BOT_CMD` changes only if you tick the box that
  shows the new command. The page lists what else is needed, and what does nothing
  on Ollama.
- Back to Claude removes every key in the table above, and the "thinking off" that
  setup puts in front of `BOT_CMD` for a small model. Channel flags taken out of
  `BOT_CMD` do not come back by themselves, and the agent's Ollama conversations stay
  in its own config dir.
- An agent with text replies would be mute in web chat on Claude: `BOT_CMD` still takes
  its reply tool away. The page warns, and a tick takes exactly those two tools off the
  list. It allows nothing: without bypass, add `--allowedTools mcp__web__reply` or every
  reply waits for a permission prompt.

Home (the list of your agents) marks these agents **Ollama**, in red when the declaration would not
launch.

## What doesn't work

- **Channel notifications.** Claude Code turns them off on other endpoints. The
  harness doesn't try to get around that. The **web** channel types each message
  into the agent's own tmux session instead, like a schedule (below).
- **Remote Control**, and Telegram as a pushed channel. Telegram still works, by
  typed delivery: the launch loads seeyourai's own `server:telegram` (also when
  `BOT_CMD` names the plugin), which types each message into the session, and the
  answer is sent back to the chat ([TELEGRAM](TELEGRAM.md#an-agent-on-a-local-model)).
- **Agent Mail is pull-only.** Peer mail is never typed into the session: typed
  input carries your authority, and a peer doesn't have it. When mail arrives the
  harness types a line of its own saying how many wait, and the agent reads them
  with `incoming_mail`. This is [typed delivery](USING.md#when-your-organization-turns-channels-off),
  which a provider agent always uses (`BOT_DELIVERY` doesn't apply).
- **Plan usage and cost.** It spends none of your plan, so it gets no plan-usage
  hook, and the usage pages don't count it.
- **The talk journal** (opt-in, `TALK_JOURNAL`) still uses your Claude login. Leave
  it off if this agent's conversations should stay local.

## How a web message arrives

The web channel runs `seeyourai internal inject`, which pastes the message in
its usual `<channel source="web" …>` envelope and presses Enter.

The envelope's attributes are `thread`, `id` and `ts`, plus `surface` when the person's
page said where they typed it: `android-app`, `phone-browser` or `computer`. It is one
channel with one set of threads; the label is a hint from the page (nothing checks it,
so it never decides who may do what) and is left out when unknown. A message relayed by another app can also carry `source_app`, `source_place`, `source_conversation` and `source_label`, claimed by that app (see "Messages from another app" in USING.md).

- It only types into the pane it is itself running in, and only when Claude Code's
  empty input box is on screen: not into a dialog, a menu, someone's half-typed
  draft, or a pane in copy mode. A busy session is fine with the `reply` tool alone:
  Claude Code queues it. With `fallback` or `text` a message waits for its turn (next
  section).
- Oldest first, whichever thread it is in.
- It presses Enter only while the box holds exactly what it pasted, looks again before
  every Enter, and counts only an empty box as submitted. One injector types at a
  time. Text a slow or killed try left in the box is recognised and submitted, not
  pasted again (notes in `<SEEYOURAI_HOME>/providers/<name>/`, reset at each launch).
- A paste that has not shown up yet may still come, so nothing else is pasted for 5
  minutes (`BOT_PASTE_LATE_MS`); then it counts as lost and is pasted again. One that
  shows up later still would leave two copies in the box.
- The harness never clears the box. While it holds anything but the harness's own text
  (a person's, or a paste Claude Code rewrote), nothing is typed: web messages wait and
  say so in their thread after a minute, schedules are skipped and logged. Send or clear
  that text, or restart the agent.
- If the text left the box and nobody saw how, the agent's transcripts decide. If Enter
  had been pressed and they don't have it, its thread is told that it may not have
  arrived, and it is not typed again; an answer that comes after all is still posted. If
  Enter had not been pressed, it is pasted again.
- `<`, `>`, `&`, word-initial `@` and paths to images are escaped and control
  characters dropped, so a message can't close the envelope, forge another, press
  keys, or attach a file with `@path` or an image's path. It always starts with `<channel`, so it can't be a `/command` or a
  `!` shell line.
- A message counts as delivered only once submitted. Otherwise it is retried every
  few seconds, and after a minute the thread says it has not arrived and why (the
  full reason is in the MCP server's log). It also waits while Ollama does not answer;
  one that fails after that is an API error in the session, which the thread hears of
  only with `fallback` or `text`. At least once: a crash at the wrong moment can deliver one twice.

- Claude Code hands a longer paste to the model inside `<pasted_content id="…">`.
  **Any message of two or more lines, or longer than about 700 characters, arrives
  wrapped** like that.

The usual reason for a wait is a permission prompt: `seeyourai agent peek <name>`,
`seeyourai agent answer <name> <choice>`. This agent's schedules pass the same check, but
are skipped (and logged) rather than retried. A schedule's path to an image that exists
is typed in backticks at the end of a line, since Claude Code would attach the picture.

### One message per turn

Claude Code folds what is typed during a turn into one next turn, with one final
text. With `fallback` and `text` that text is the answer, so the harness types a
message only when the turn before it has ended and its answer is posted.

- Hooks say when: `UserPromptSubmit` opens a turn, `Stop` and `StopFailure` close it
  (`turn.json` in `<SEEYOURAI_HOME>/providers/<name>/`). The harness adds them to
  the agent's own settings at launch, so a running agent gets this with its next restart.
- An interrupted turn runs no hook. It counts as over when the screen has not changed
  for 20 seconds and shows no running turn, or after 15 minutes without a sign of
  life. Its message then gets a notice, once there is something else to type. So does
  one the session died on, at the next launch.
- A turn the screen shows running ("esc to interrupt", or the spinner's line) is not
  ended by the clock while it shows a sign of life. Messages wait, and their threads are
  told after 10 minutes. It ends by itself, and a restart always ends it. Esc does as
  above, unless what is left on the screen still looks like a running turn and something
  in it moves (a clock). A screen that has not moved at all for 15 minutes counts as no
  running turn (the spinner's seconds move). One that moves counts as over after 30
  minutes (`BOT_TURN_LOOKS_RUNNING_MS`) in which neither the session's transcript nor a
  sub-agent's was written, while something waited to be typed all along (a machine that
  slept starts the count again). Each turn ended so adds a line to
  `<SEEYOURAI_HOME>/providers/<name>/turns.log`: when, how long it was watched, and how
  long without a sign of life.
- If such a guess is wrong, the turn may take in the next message. So the messages of a
  turn that was only given up count as part of the next one until a hook says a turn
  ended: its text is then posted nowhere, unless all are in one thread. That is kept over
  a launch, for `--continue` and `--resume`: after a crash the first answer may be withheld.
- A message that Claude Code has queued behind a turn stays open when that turn ends.
- Only the agent's own session ends a turn. A `claude` the agent starts itself runs the same
  hooks and is ignored by its transcript, except one that resumes the agent's conversation,
  or whose whole prompt is a web message's envelope. A turn ended by Esc, after which
  the agent goes on in a new session (`/clear`), ends at the first Stop of that session.
- Waiting is not a fault: the thread hears of it only after 10 minutes.
- A schedule that comes due during a turn waits too, and goes in at the first minute
  that finds the agent idle (also after a restart). After an hour it is dropped, and logged.
- What a person types at the terminal, and reports of background tasks, can still join
  a message's turn. That message gets a notice instead of an answer.

## How it answers

| `--replies` | |
| --- | --- |
| `tool` | The `reply` tool, as on Claude. Small models forget it, or repeat it: a 2B model posted 7 or more answers to one message. A message it forgets gets no answer at all. |
| `fallback` | The default. The same, and the turn's final text is posted when the model forgot. |
| `text` | **Text replies.** No `reply` or `react` tool; the turn's final text is posted. With the same 2B model, 10 of 10 messages got exactly one answer. |

Text replies are `--disallowedTools mcp__web__reply,mcp__web__react` in `BOT_CMD`
(in place of `--allowedTools`) together with `BOT_PROVIDER_REPLY_FALLBACK=1`. The web
channel then offers no tools and tells the model to answer in plain text. What that
costs: no pictures or reactions from the agent, one answer per turn, and everything the
next section says about the fallback.

## When the model forgets to reply

Only the `reply` tool reaches the thread, and small models often just answer in
their session. Unless `BOT_PROVIDER_REPLY_FALLBACK=0` (`tool`), a Stop hook in the agent's own
`CLAUDE_CONFIG_DIR` (`settings.json`; the harness adds and removes it at launch)
posts the turn's final text to the thread of the web message the turn left unanswered.

- **Transcript text then reaches the web thread**, including whatever the model
  wrote about files or tool output in its last message. Anyone who can open the
  agent's threads can read it.
- Only when every prompt of the turn was a web message and all of them, answered or not,
  are in one thread. If the turn also took in something typed, a schedule, a background
  task's report, or messages from two threads, each unanswered message gets a notice in
  its thread instead: `[See Your AI] I couldn't match an answer to this. Please send it
  again.` (A later answer to that message is not posted, only logged.) An API error gets one too, and with text replies so does an empty answer.
  Reactions and subagents post nothing. All of it is logged.
- A notice is an `out` line with `"unmatched": ["<message id>"]`, once per message. If
  the hook fails, its turn's messages get one with `"unsure"` instead: an answer can
  still follow. If even that cannot be written, the turn counts as interrupted, and they
  get it then.
- Answered means a successful `reply` into that message's own thread, after the
  message arrived. One to another thread doesn't count, and stays where it went.
- Once per message. Several messages in one turn share one post.
- The thread comes from the envelope the harness typed, and the message must really
  be in that thread's file. Message text can't name another thread.
- The record is an ordinary `out` line plus `"fallback_for": ["<message id>"]`, cut
  at 8000 characters. Posts and failures are in the agent's `.watchdog/harness.log`.
- It needs Claude Code to run the hook: `disableAllHooks` stops the launch, and
  flags in `BOT_CMD` that skip user settings turn it off unnoticed.

## Security

- **It can't fall back to your Claude login.** Its environment drops every ambient
  `ANTHROPIC_*`/`CLAUDE*` variable and it has its own `CLAUDE_CONFIG_DIR`. An
  unknown provider, a missing model, a bad URL, a config dir that is yours, or a
  `BOT_CMD`/project setting that would re-point it stops the launch with a reason.
- **Permission prompts stay on.** Claude Code's default mode, `auto`, has the model
  judge its own tool calls, which is no check with a small local model. The harness
  appends `--permission-mode default` unless `BOT_CMD` picks a mode, and refuses
  auto mode and skipping permissions without `BOT_PROVIDER_ALLOW_BYPASS=1`. Small
  models follow instructions hidden in what they read more readily than large ones;
  allow bypass only for an agent whose account has nothing to lose. (Its first launch
  then stops at Claude Code's own warning; attach once and accept it.)
- **`BOT_CMD` is one plain `VAR=value … claude flags`**, so that what is checked is
  what runs: no shell, redirection, variable other than `$HOME`, or `--settings`.
- **`reply` sends files only from the agent's own folder**, nothing under a dot-name,
  since it is usually allowed without a prompt. `BOT_PROVIDER_ALLOW_BYPASS=1` lifts it.
- **Project settings, hooks and MCP servers still apply.** Only the endpoint
  changes, not what the agent's folder can run.
- **Ollama has no login.** Anyone who can reach its port can use it, so keep it on
  loopback or a private network. A plain `http` URL to
  another machine sends every prompt in the clear.
