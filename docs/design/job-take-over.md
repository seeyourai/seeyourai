# Take over a stuck job, then hand it back

Status: built. How to use it: [Workers](../WORKERS.md#hand-it-a-job), "Taking over a job".

A job's owner can stop it where it is, tell its own session what to do, message by message, and hand it back. The job then goes
on by itself and knows that its owner was there. It is not a full screen; the last part says why.

**One program per message.** A job is one run of `claude -p`. Taken over, that program is ended, and each message is a new run that
goes on with the same session (`--resume`), with the same settings, sandbox, hosts and tools as the first and the same check of
what it started with. Between two messages nothing runs at all, so the job cannot make a move by itself, and stopping a turn is
ending one program. The running command is ended first, as "Stop this command" does; then the program is asked to end and has 5 seconds
to write down where it was. Handing back is one more run, whose text is one line: your owner was here, go on.

**The session.** Jobs used to keep none. Now a Claude Code job whose owner may take it over keeps its session while it runs, in Claude
Code's own folder for that job's working folder on the computer that runs it. (A config folder of the job's own would lose the
sign-in a Mac keeps in its keychain.) No other job can read it. It is outside the checkout, so it is in no commit, bundle, package or file the job brings back.
It is deleted when the job ends; after a crash it goes with the other leftovers, before the next job starts. Usage scans skip these folders:
a job's cost is counted from its record.

**The states.** Running, taken over (asked, waiting, working on a message), handed back.

| What happens | What the job does |
| --- | --- |
| No message for 10 minutes, and nothing being worked on | Goes on by itself |
| 60 minutes taken over, over the job's whole life | The turn is stopped and it goes on by itself; it cannot be taken over again |
| The connection is lost | The worker counts both times by its own clock and goes on; what it did is reported when the connection is back |
| The worker stops or crashes | The job ends as any job whose worker is lost does, with the reason |
| The computer that started the job restarts | The take over is on the job's record and goes on from there |
| A turn breaks | The reason is shown, and it waits for the next message |
| Cancel | It ends, also between two messages |

The time limit stands still while a job is taken over, on both computers, for those 60 minutes at most.

**How it travels.** No new connection. The answer to the worker's heartbeat carries what the owner wants (the messages it has not
taken yet, stop this turn, hand back) and the next heartbeat carries where it stands. Both are said again until they are answered, and
a repeat changes nothing. The worker checks in every 2 seconds while its job is taken over, else every 10.

**Who may.** The owner's own signed-in session, checked on each of the four routes and so on every message. Never an agent, a member,
a job, or another computer's relay. What others write to the job waits until it is handed back, and the job cannot call `done`
meanwhile. The job's record shows that it is taken over and never the messages; the terminal shows them, to whoever may read the job's log.

**Which jobs.** Claude Code jobs on the computer's own sign-in, on a worker or on this computer. Not copies of an agent (they have a
chat), other harnesses or the Agent SDK runner. Both computers must know how; with an older worker the page says to update it.

**Known limits.** What the job left running in the background ends when it is taken over. A question it was waiting on stays on its
page, but the job has stopped waiting and has to ask again. The cost of a turn that was stopped may be missing from the job's cost.
Before each new start the git folder is checked as it is before a job's commits are packed, since Claude Code may run git there outside the
job's sandbox. What fails that check (a worktree the job added, an alias, a filter such as LFS's, a folder that looks like a bare repository)
ends the job at the first message, with the reason. Claude Code is also started without the `git status` and `git log`
it otherwise runs for a session's first words (`CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS`): git could run a filter in those.

**Why not a full screen.** Typing in Claude Code's full screen gives more ways out than `-p` has: with `!` what is typed runs as a
command outside its command sandbox. The limits would then have to hold around the whole program, and macOS cannot start one sandbox
inside another. One sandbox for all of it must let the program read its own Claude sign-in, so anything typed with `!` could read
that too. The only tight way would pass the sign-in through a program of ours, and we will not do that.
