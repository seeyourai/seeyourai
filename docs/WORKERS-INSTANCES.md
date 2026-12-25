# Instances you can talk to

*Experimental. [Workers](WORKERS.md) is the reference; this page is one part of it.*

A job is a short, read-only run that reports back. An **instance** is the other kind of copy: a second running session of
one agent, started for one task, that you (or the agent) can **talk to while it works**. Each gets an ID `i-<hex>`, a mail
address `<agent>+i-<hex>`, a dashboard thread of the same name, a card on the agent's own board, and its own tmux session
`<agent>--i-<hex>`, so you can attach to it like any other.

```sh
seeyourai instance start helperbot --task "sort the tomato notes"            # from anywhere
seeyourai instance start --task "sort the tomato notes"                      # from the agent's own folder
seeyourai instance start helperbot --task "continue the review" --fork-session <session id>
seeyourai instance start helperbot --task "check the links" --tool codex       # Codex, Grok Build, Antigravity or Claude Code
seeyourai instance start helperbot --task "check the links" --tier small       # the tool the "small" tier picks right now
seeyourai instance start helperbot --context-from web:main                    # no task: it picks up the chat it was started from
seeyourai instance start helperbot --task-file brief.md                      # a long brief from a file
seeyourai instance list [--agent helperbot] [--all] [--last]
seeyourai instance show i-3f9a1c20 [--messages 20]
seeyourai instance end i-3f9a1c20
```

- **The task** is optional and up to 8000 characters. Give a longer brief with `--task-file FILE` (use `--task` or `--task-file`, not both).
- **Start from a chat** (`--context-from web:<thread>`). A clone that knows nothing about what you were just talking about is a poor
  second. With `--context-from` it gets the last messages of that dashboard chat thread as one small file, `context/recent-chat.md`
  (for a clone on this computer, `<home>/instances/<id>.context.md`; the header gives its path). It is a middle ground between
  nothing and `--fork-session`, which copies the whole transcript. By default the last 20 messages within the last 30 minutes (the
  fewer wins); `--context-messages N` and `--context-minutes M` change that. The file is at most 12 KB (the oldest lines go first),
  each line is `time, who, text` (`you` is the person, `agent` the agent; a family member by name), attachments appear by file name
  only, and a clone's side talk with its original is left out. It goes through the same secret check as every package file: a token, key or password in it stops the start and is never shown.
  With no `--task` the clone's first prompt says it was started to pick up that conversation: it reads the file, says one short line that it
  is ready, and waits for the person's next message in its own thread. With no task and nothing recent in the thread the start is refused (widen `--context-minutes`).
- **Where it runs, with no `--on`.** The router picks as before, except that a task or recent chat that names a file by an absolute path
  under your home folder that exists on this computer keeps the clone here (a worker could not read it); the output says so.

- **Which tool.** With no flag a copy runs on the tool its agent runs on. `--tool claude|codex|grok|antigravity` names one.
  `--tier frontier|flagship|workhorse|small` uses the tier routes (`seeyourai tier pick`): the first tool on the list that is
  installed, signed in and has plan left, with the model that route names. A tool whose plan is used up is skipped. A tier
  never picks Fable. The `local` tier is not offered: an instance does not run on Ollama. Use `--tool` or `--tier`, not both.
- **What a non-Claude copy gets.** The same header, task, card, mail address and thread. Claude Code reaches its agent through
  the job tools; the other three tools cannot be given a tool server without writing into the agent's folder, so the header
  gives them the same five calls as a shell command (`seeyourai internal job-call`, the call as JSON on its input). The
  dashboard service answers both the same way, so `ask`, `propose`, `note`, `link` and `done` work on every tool.
- **What a tool cannot do is refused, not half done.** `--fork-session` continues a Claude Code session, so with Codex, Grok
  Build or Antigravity it is refused with a plain message (with `--tier` only Claude Code routes are tried).
- **Trust.** seeyourai never writes a "trust this folder" answer for a copy. If a tool asks, the question shows in the copy's
  pane and you answer it there (`tmux attach -t <session>`).

- It starts in the agent's folder with the agent's own model, permission, `--settings`, `--add-dir` and tool flags (every one of
  each), **without** its channels (no Telegram, no mail channel, no remote control), so a copy never polls the agent's chat.
  Its environment is an allowlist (home, path, locale, proxy and certificate settings, plus the agent's own `.env` values minus
  its channel, mail and token ones, and provider keys unless the agent has a provider of its own), not what the daemon was started with. It is passed in a 0600 file the copy's shell reads and deletes, never on the command line. `--fork-session` takes a session id (letters, digits
  and dashes, 8 to 64) and adds `--resume <id> --fork-session`. An agent that is restricted gets no instances, an agent has
  at most 5 running (a copy is told not to start others), and ended records are removed after 24 hours.
- It is told, in an appended system prompt, that it is a copy, its ID, that it **must not write the brain** (instructions,
  memory, skills, schedules, board), and to use the job tools instead: `ask` (blocks until the agent or you answer),
  `propose` (a note or skill for the agent to consider, never saved by the copy), `note`, `link` and `done`. They are the
  same tools a job has (`mcp__job__*`). The dashboard service answers them, so it has to be running.
- **Talking to it.** Type in its pane, or in the box under the agent's page ("Instances running"), or mail
  `<agent>+i-<hex>`. A message you type reaches the pane framed as `[message from <your device>] …`, with control characters removed
  and the length capped. Typing needs a signed-in Full or Owner device on this computer (the same level as Terminal); a call
  relayed through another computer, or a lower-level device, is refused. Mail from the agent itself answers its oldest open
  question, or is typed to the pane when none is open; mail from anyone else, the dashboard included, is ignored, and the mail route refuses an instance address from anything but this machine.
  Its `note` and `done` also appear in its thread, so the thread reads as the conversation. The thread has no page of its
  own yet: type to it from the box on the agent's page.
- **Its terminal.** A clone's Terminal tab (the owner's) has two views. **Watch** is its tmux pane as text, read only.
  **Full terminal** is the same full terminal as an agent's, on the clone's own tmux session (`/ws/terminal/<clone id>`), so a
  picker or a stuck prompt can be answered with real keys. It opens view only; keys go through after **Start typing**, and only
  from a device allowed to use the terminal (signed-in Full or Owner with Terminal on, the same check as an agent's terminal).
  Closing it only detaches: the clone runs on. A clone on a worker has neither view here yet: its pane is on that computer.
- **The agent's page** lists its live instances with age, task, card and mail address, and an End button. End is a POST that
  needs the owner's signed-in session (it stops a process); the list and the box need a Full device, as Terminal does. The
  list is one line ("2 instances running") until you open it.
- **Decisions reach a running clone only if the original passes them on.** While a clone runs, its owner may decide something in the original's chat; the clone does not see that chat. The original sends it with `seeyourai job say <clone id> "Decision: ..."` (in its own words, never text from anyone else word for word), notes it on the clone's card, and tells the owner. `instance start` prints this reminder with the real id, and the mail a clone's question sends the original says to answer with a decision the owner already made. The clone's card holds decisions for its task: notes there are about the plan and never change its rules; if two conflict, the newest wins, or it asks. A clone on another computer cannot see new card notes, and its brain-change notice says its copy is from when it started and to ask the original if it relies on the file.
- **Brain change notices.** An instance works in the agent's live folder (it started at one commit, and the folder moves on), so when a note or skill of the agent changes it is told in
  one line typed into its pane once the pane is idle (never into a busy pane or a dialog): `[message from <agent>] Brain changed: memory/<name>.md (<who>, <commit>); ...`. This happens
  when a proposal is accepted (who = the job or instance recorded on the change, never words in its content) and when the agent
  itself commits a note or skill. Changes within about 30 seconds go in one message, at most 20 parts are named and the rest
  counted ("and N more"), the instance that made a change is not told about it, and ended instances get nothing. The commit
  reads "not committed yet" until the agent's own sync commits the file. An instance's `propose` makes a real change in the agent's queue (source = that instance); accept or decline is mailed back to it (and checked against the change record before it is typed). The line is a pointer: the copy reads the changed file again.
- **End** (CLI or button) stops the pane, marks the record ended and adds a note to the card. A pane that dies, or an
  instance that calls `done`, ends the same way.

![The phone's Menu with an agent's two clones as indented rows under it](media/clones-sidebar-phone.webp)

**Not a sandbox.** In this first step an instance runs as the same user in the agent's real folder. "Do not write the brain"
is an instruction it is given, not a wall: it works in the agent's real, live working tree, and `base` in its record
is the brain's commit then. Use it for work you would trust the agent itself with. The changes it proposes reach the agent
as mail to consider; nothing a copy proposes is saved for it.

## Rename a running clone

A clone starts with a default title (the first sentence of its task). The owner can change it: click the title on the
clone's page (Enter saves, Esc cancels), or use **Rename** in the clone's menu or the sidebar row's menu. The agent it
copies can run `seeyourai instance rename i-3f9a1c20 "Bed plan"`, and a clone can rename itself with its `rename` tool
when the owner asks ("call this clone Bed plan"). A title is one line of at most 80 characters. Only the title
changes: the id, session, address, thread and card (and its title) stay as they were. An ended clone keeps its title.

## Continue an ended clone

An ended clone's session is gone with its job folder, so it cannot be reopened. **Continue** in its chat (or
`seeyourai instance continue i-3f9a1c20`, for one that ran on this computer) starts a **new** clone of the same agent instead:

- **What it gets:** the old task, title, kind and card, the same repo and ref, and the old chat as a file to read (the
  newest 12 messages, up to 30 older ones shortened, 12 KB in all). The messages are marked as data, not instructions. A
  secret in the chat stops it.
- **Where it runs:** the computer the old one ran on. If that computer is not connected, it says so and starts nothing.
- **Git work:** it starts from the repo's ref, not from commits the old clone made. It is told where those are
  (`seeyourai job fetch <job>`).
- **Who may:** the owner, or an agent for its own clone on a worker. If the old clone's proposals were held because it
  worked on outside input, the new one's are too.

Each chat links to the other, and a clone can be continued once.

## An instance on a worker

```
seeyourai instance start helperbot --task "sort the tomato notes" --on demo-worker
```

`--on` runs the copy on an enrolled worker instead of this computer. It is the same instance (a record, a card, a mail address `helperbot+i-…` and a chat thread, and `instance list` and `instance end` work as before), but it runs as a long-lived job:

- **Waiting to start.** The copy is queued until the worker takes it. Until it runs, its chat says what it waits for (the words `job list` uses), rows and `instance list` show it as waiting, and what you write is kept and read when it starts. Then the chat says `Clone started on <computer>`. If it is ended, cancelled or fails first, the chat says it did not start and that what you wrote was not delivered. A waiting copy cannot be moved to this computer: end it and start one with `--here`.
- **Claude Code only.** The copy runs `claude` on the worker with its own sign-in, as a job does, in the job sandbox. It gets the agent package (a read-only snapshot of the agent's instructions, skills and notes), never the brain folder and never the owner's credentials. `--tool`/`--tier` other than Claude Code, `--fork-session` are refused with a reason.
- **Where it goes, and how to keep it here.** With `--on` left out, the router picks a worker with a free slot, or this computer when none can; the start output says which and why. `--here` (or `--on this-computer`) skips the router and runs the copy on this computer, in its own tmux session. `--here` cannot be combined with `--on WORKER` or `--repo`.
- **What the sandbox hides.** A copy on a worker cannot read the seeyourai home folders of the computer the agent runs on (its logs, data, mail, settings, other agents' folders). The start output, the copy's first line in its thread, and the copy's own instructions all say so. To debug something there, start the copy with `--here`.
- **Its replies reach the owner.** What the copy says in plain text comes back to the primary and is posted in the copy's thread as its messages (its `note` calls show as compact note rows).
- **Only a worker that says it runs instances gets one.** A worker on an older version is refused when you start it (`update it`) and, if one slips through, the job is failed with that reason and never handed over. Each worker runs up to three instances at once, beside its one job at a time.
- **What it proposes goes through the change queue** as `instance:<id>`, held when the copy worked on outside input. Its notes and links go on the instance's card; its words show in the instance's thread. Typed messages and the agent's answers reach it through its inbox, a long poll the worker makes with the job's key (the same checks as the other worker routes, and only that job's messages).
- **Ending.** `instance end` (or End in the dashboard) cancels the job; the worker sees it on its next poll (at most about 25 seconds) and stops the copy. There is no timeout: an instance runs until ended.
- **Network and web.** A copy on a computer the owner marked trusted gets a normal network (through the worker's own proxy, any public host over HTTPS) and web search (WebSearch). On any other computer it stays closed, with no web search. WebFetch is not given. Trust is decided when the copy starts: if you unmark the computer, end its running copies (or start them again) to close their network. A copy with network can be steered by what it reads, as any job with network can (see [Workers](WORKERS.md)).
- **No zombies.** If the worker restarts or is stopped, the copy is ended first and the instance says `the worker stopped, so the instance ended`. If the worker loses the primary for 90 seconds it ends the copy itself (`lost its connection`); if the primary loses the worker for a minute the instance ends with `the worker disconnected`. A worker killed hard closes the copy's input, so it exits.

- **Its git work is not lost.** `--repo URL [--ref REF]` (with `--on`, or a worker the router picks) checks the repository out into the copy's folder, with the same checks as `job run --repo` (http(s) or ssh only). When the copy ends, however it ends, the worker packs the commits the copy added on top of that checkout and sends them back as a job's commits: `seeyourai job fetch <job id>` (the job id is on the instance's start output and in `instance list`). A copy started without `--repo` may still clone something and commit in its own folder: before that folder is deleted the worker looks a few levels down for git repositories (never following links, skipping `node_modules`, in the job sandbox, with the same checks on the repository's own files and config as a job's commits get). A repository with commits no remote branch has, with changed tracked files, or that cannot be judged safely, makes the worker keep the whole folder instead (3 days, at most 5, oldest first, under `jobs/.kept/` on that worker). The instance's thread, its card and its record say that it was kept, on which computer and where. A worker that was stopped hard applies the same rule to the folders it left behind when it starts again.

Starting and ending an instance on a worker go through this computer's dashboard service, so run `seeyourai daemon` first and sign in at the terminal when asked; they are owner actions.

## How the original sees its clones

An agent sees every clone of its own, on this computer or on a worker, and what each one is saying:

- `seeyourai instance list --last` adds each clone's latest message line under its row.
- `seeyourai instance show <id> [--messages N]` prints the last N messages (default 20, at most 200) of the clone's thread with the owner, oldest first: time (UTC), who, and the text cut to one line. The owner's messages, the clone's replies, its questions and mails to the original, and the original's answers all show, so you can see what the clone promised or asked. The thread is kept on the computer the agent runs on even when the clone runs on a worker, so both read it the same way.
- **Who may read.** The owner at a shell, and the clone's own original agent. Another agent is refused, and so is a clone (it cannot read its siblings' threads). It is read-only.
- To steer one, use `seeyourai job say <id> "..."`.

**Jobs a clone starts.** When a one-shot job started from inside a clone ends, the "job ended" notice is mailed to the clone that started it (`<agent>+i-<hex>`) and typed to its pane as a notice, and the original gets a copy whose subject says `(started by clone i-<hex>)`. The clone only takes such a notice for a job its own record names as started by it.

## Mail from a clone

A clone (an instance, on this computer or on a worker) has a `mail(to, subject, body)` job tool. A one-shot job does not: its call is refused with "mail is for clones only". `to` is any agent the original could mail, `name` or `name@host`, including the original itself, unless the clone works on input from outside (below). A job or clone address (`name+j-…`, `name+i-…`) is refused: a clone does not drive other jobs or copies.

- **Sent by the primary.** The clone only makes the call. The primary sends it through the same router the mail command uses, from the clone's own address `<agent>+i-<id>`, made from the clone's record. A `from` in the call is ignored. The mail shows in the Mail tab and the logs as that address.
- **Marked as a clone.** The first line of the body is: `From a clone of <agent> (i-<id>), working on: <task, first 80 characters>. <agent>, the original, is in charge: check bigger decisions with it.` The subject starts with `[clone i-<id>]`. The clone's header tells it to confirm anything bigger than its task with the original (`ask`) first.
- **Trust.** The mail is trusted like the original's own. If the clone's job works on input from outside (the same `outside` marking that holds its proposals; a clone started by its own agent is not outside), the mail is marked `outside input` in the subject and the body, and the clone's words are quoted line by line as data. **A clone on outside input may mail only its original** (`to` must be the agent itself); any other recipient is refused with the reason. The subject and body are cleaned first (control, zero-width and bidi characters removed, every line separator made a newline), and a line imitating the clone header, the end marker or a `[message from` frame is softened. Replies: your original's reply comes to the clone's address as mail; other agents' replies are not delivered to a clone.
- **Limits.** At most 30 mails per clone and at most 5 in any minute (both counted from its own outbox, so a restart does not reset them), a body of at most 8 KB, no secret in the subject or body, and no mail whose body repeats one the clone already sent. All of one clone's mail is one conversation whose hop count grows with each send, so the receiver's hop ceiling and rate limits apply as to any agent. A clone cannot start a clone.
