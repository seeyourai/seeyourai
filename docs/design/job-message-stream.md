# A read-only message stream for a worker job

Status: design. Nothing here is built.

A running job already talks to its primary through the job tool server (`ask`, `propose`, `note`, `done`), and the primary checks the job key and that the job is not finished. One more call fits there:

`seeyourai job messages [--thread T] [--before ID] [--limit N]` (tool `messages` in `lib/jobs/job-tools.ts`, route on the job's own path in `job-files.ts`, answered by the owner's computer).

- **Scope**: the job's own agent only (taken from the job record, never from the request), owner threads only. No other agent's threads, no thread with a member's message, no `private` thread unless it is the one the job was started from. Same filters as the snapshot, including secrets and attachment names.
- **Auth**: the existing job key; refused once the job is final or cancel was requested.
- **Limits**: at most 20 calls per job and 3 per minute, 50 messages per call, 64 KB per answer; pages by `--before <message id>`.
- **Log**: every call is a line in the job's events (thread, count), so the owner sees what was read.
- **Tests to add with it**: wrong key, finished job, another agent's thread, a member's thread, rate limit, paging.
