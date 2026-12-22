# Take over a job from another computer

Status: design. Nothing here is built. Today the owner can watch a job's terminal, message it, stop one command or cancel
it ([Workers](../WORKERS.md)). With take over the owner types in the job's own session, then hands it back.

**The session.** A job is one `claude -p` process fed by a pipe, so nobody can type into it. Take over stops the current tool
call, closes that process and starts `claude --resume <session>` in a pseudo-terminal in the same folder. Hand back closes
that and resumes as a job, telling it the owner was there. Two things must change: jobs run with
`--no-session-persistence`, so a session must be kept, in a folder deleted with the job; and a `taken over` state must pause
the time limit. Claude Code only. To prove first: that a session resumes from `-p` to full screen and back with nothing lost.

**The keys.** The worker dials out and listens on nothing. The heartbeat reply says "take over", and the worker opens a
WebSocket to its primary over the same pinned HTTPS, with the job's key, for this job only: screen bytes up, keys and window
size down. The page joins it like Full terminal does, view only until "Start typing". If either side drops, the job is handed
back after 10 minutes.

**Who may.** The owner's signed-in session, checked at opening and again before typing. Never a member, an agent or another
computer's relay. One person types at a time. The log records when, not the keys.

**The sandbox.** The session keeps the job's sandbox, hosts and tools: it is not a shell on the worker. Full screen has more
ways out than `-p` (`!` commands, `/permissions`, `/login`), so the limits must hold in the operating system's sandbox around
the whole program, not in Claude Code's settings; a worker that cannot do that refuses. Raw screen bytes cannot be masked
reliably: they go to the owner's browser and are not kept.
