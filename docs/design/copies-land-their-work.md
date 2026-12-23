# Copies land their own work

A job on a computer the owner trusts builds a change, has another job review it, fixes what that one finds, and lands it. The agent hears once, at the end: merged, or stopped and why.

**`helper(task)`** starts a reviewer and waits for its words. The runner packs the job's commits as they are now and sends them to the primary; the reviewer gets exactly those. Same agent and repo, an agent's rights (no web, no extra hosts, no API key), on a trusted computer: one with room, else it waits for the first that has some ([how](../WORKERS.md#a-reviewer-when-the-computers-are-busy)). The primary writes the frame of its task and quotes the job's words inside it. It ends when its parent does.

**`land(title, text)`** packs the commits again and asks the primary to land them. The primary checks its own records, brings the commits into the owner's checkout the way `job fetch` does, makes them one commit, and runs one file: `config/land` in the agent's folder. The title and the text are files named in `LAND_TITLE_FILE` and `LAND_TEXT_FILE`. The sign-in to the git host stays on the primary.

- **The landing file** is set on the primary by the owner or the agent. A job cannot name, see or change it.
- **On per agent and repo**, off by default, by the owner's own sign-in: `seeyourai job landing allow <repo> --agent <name> --into <checkout>`.
- **The base** must be in the remote's default branch, fetched at that moment. A job started on an unmerged branch lands nothing: that branch's own commits were not reviewed here.
- **What is new is told first**: when everything else allows the landing, the primary looks once more at the default branch (commits that change the same files), the agent's notes (the look-up `find` uses, with its rules), the card's comments, late answers and whether a message was sent. Anything there is given to the job as quoted data in place of the landing, and it must call `land` again. The look runs behind `land {"wait":true}`, so a worker of an older release shows it too. All checks are made again after the look, and the landing uses the very commit of the default branch that was looked at.
- **One commit lands**: the files of the reviewed commit, on that base, with the title and the text as its message. Git plumbing makes it (no hook, nothing checked out), and its files are compared with the reviewed ones. The reviewer reads the diff between the two, so nothing that was added and taken out again in between gets into the history unseen.
- **The verdict** is read by the primary from the reviewer job's own record, for exactly the commit being landed. One review of that commit must say SHIP and none FIX FIRST; one that ended without a verdict does not count. New commits need a new review. A verdict is a whole line; any other line that starts with the word means none was given, a blockquote is passed over, and words cut at the size limit give none.
- **OWNER DECIDES**, once, on any commit of the job, stops its landing for good and tells the agent.
- **Limits**: 4 helpers a job, one at a time, one level deep, never longer than the parent has left; 3 landings a job, 30 minutes each, one at a time per repo.
- **A dashboard that dies in the middle**: the landing file's process is written down before it may run. After the restart that whole process group is ended, and until it is gone the repo counts as busy. What it did is then `unknown: it may be merged, look at the repo`, on the job, the card and the notice, and the job may not land again. The same is said when the file was killed, cancelled or out of time.
- **Nothing** for a job on outside input, on an untrusted computer, of a restricted agent, or about another job's commits.
- **The card**: a job that landed and then ended done has its card marked done by the primary, from its own record of the landing. Only that card, only from the In Progress lane, never one on hold or the owner's, and not when the job's last commit is not the one that was merged. The landing's gate is asked again first.
- **Shown**: each start, verdict and landing on the card, with the commit and the landing file's hash. **Undo**: `seeyourai job landing remove`, cancel the job (it stops a landing under way), or revert the merge.

| Hostile code in the job tries to | What stops it |
|---|---|
| say it was reviewed | the primary reads the reviewer's record, not the job's words |
| write the reviewer's verdict in the brief | the brief is quoted in the primary's frame. A reviewer can still be fooled: this is the weakest wall |
| ask again until one says SHIP | every review of that commit counts, and OWNER DECIDES stays |
| swap the commits after the review | the commit is read from the bundle that is landed |
| hide something in a commit in between | only the reviewed files land, as one commit |
| land an unmerged branch it was started on | the base must be in the default branch |
| put a command in the title or text | they arrive as files, never as arguments or shell words. No reviewer reads them, and they are the commit message: a landing file should refuse words its git host acts on, such as `[skip ci]` |
| talk the reviewer round from inside the repo (its agent instructions, a comment) | nothing but the reviewer: the weakest wall again |
| change the git host's own checks (workflow files) | the reviewer. The host may run them, with the repo's secrets, once the branch is pushed: let the landing file refuse such a change |
| change what a reviewer's setup runs | setup runs at the commit the change builds on |
| run code on the primary | commits are only fetched. **The landing file must not run the repo's code** (its tests, hooks or scripts): leave that to the git host's checks |

**Later**, for installs that are not the owner's own computers: a page for the switch, a landing file pinned by hash, limits the owner sets, a review from a second model, landing for a clone on the agent's own computer.
