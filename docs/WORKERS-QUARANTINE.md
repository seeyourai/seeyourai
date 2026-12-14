# Quarantine: memory from outside input is kept, not loaded

*Experimental. [Workers](WORKERS.md) is the reference; this page is one part of it.*

A note or skill learned from outside input can carry a prompt injection, and a note merged into memory is read at the
start of every session. So when a job works on input from outside the owner, what it proposes is not queued for accept.
Its text is kept in the agent's data folder instead, outside the brain: `<home>/data/<agent>/quarantine/<change-id>.held`.
That keeps it out of git and autosync and out of any folder a tool reads `CLAUDE.md` or `AGENTS.md` from, and nothing imports
it. The change record is kept with state `quarantined`.

A job counts as outside input when it is not started by the owner: any job made over the API without the owner's signed-in
session (an agent starting a job) is marked `outside: agent`, and `seeyourai job run --outside` or an `outside` label of
your own (for example `mail`) marks one too. The owner's own Run now and a queue run the owner started are not outside.
The mark is copied to the change when the job proposes, and a job cannot set or clear it. A job working on outside input
cannot archive a skill. An agent has at most 20 held changes (apart from the 50 queued ones), and a held change nobody
promotes or drops is deleted after 14 days. A change record with no trust mark counts as trusted only if it was made before
this existed.

`promote <c-id>` is the owner's, signed in, from the dashboard (Held for you), never from the command line: the agent may have read the text, so it cannot promote it, and it must not copy the text into memory by hand. The command line answers with that reason. Promote moves the
held text into the brain as a normal accept would (one path built from the kind and slug, not committed), stamped from the
record with `source`, `outside_input` and `promoted_by: owner`; front matter in the text is replaced from the record. If it is
refused (the file changed since, or is already there) the change stays held. `drop <c-id>` deletes the held text and is the
agent's or the owner's, like decline. `seeyourai brain changes quarantine` lists what is held.
