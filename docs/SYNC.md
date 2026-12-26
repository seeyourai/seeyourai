# Sync — the repo is the brain

The agent's repo *is* its memory. The harness keeps it in sync with the remote
automatically, so the brain is continuously backed up and (optionally) shared
across machines.

## What runs

- **On the tick** (`autosync` in [src/brain/sync.ts](https://github.com/seeyourai/seeyourai/blob/main/src/brain/sync.ts), once an hour by default): if the
  working tree has changes, commit them, then push. If the push is rejected
  because the remote advanced, `fetch` + `rebase --autostash` local commits on
  top and push again (bounded retries). Commits the agent made itself, or that were made offline, are pushed too,
  also while a file is held back. Each push and fetch is given up after 30 seconds.
  The tick saves every agent after all their schedules have fired, never one repo by two
  ticks at once (see "A tick that runs long" in [SCHEDULES.md](SCHEDULES.md)).
- **How often** is `GIT_SYNC_EVERY` in the agent's config: `1m`, `1h` (the default), `1d`, or plain minutes
  such as `15`. The tick saves only when the last good save is at least that old (its time is
  `.watchdog/last-sync-ok`). A save that failed or was held back is tried again on the next tick, not
  after a full interval. `GIT_SYNC=off` still wins. To save right now, run `seeyourai agent sync <agent>`.
- **On restart** (`watchdogSyncRepo`, same file): same commit, then rebase onto
  `origin/<branch>`, then push, before relaunching the agent — so each launch
  starts from the latest. A restart always saves, whatever the interval.

Both operate on **BOT_DIR** (the agent's folder), never on the harness checkout, and
both are skipped when BOT_DIR isn't a git repo or `GIT_SYNC=off` (what `seeyourai agent new`
sets in an existing folder or a clone, unless asked). Without an `origin`, changes are
committed and nothing is pushed; an `origin` that was there and is gone is a failed push
(removed on purpose: delete `.watchdog/HAD_REMOTE`). The tick half
needs the tick (run by the dashboard daemon; `seeyourai background on`; the one-line install sets it up).

## What the brain holds

The brain is the agent's definition, instructions, memory, schedules and task board; what lives where is in [The brain](BRAIN.md). Everything the agent *produces or receives* (chat threads, attachments, mail, logs, screenshots, downloads) stays out of git.

The sync enforces this for **new** files, in the agent's folder and in the shared folders it commits. Before
each commit it leaves out any new file that is a secret (below), or an untracked file that is an image or video or archive (`png jpg jpeg gif webp mp4 mov webm mkv heic zip tar tgz gz 7z`; not `pdf`, which can be a real note), is over
5 MB, or sits in a folder seeyourai owns for state: `.watchdog`, `attachments` and `canvas` at the top of
the agent's folder, or `node_modules` anywhere.
Ordinary folder names such as `data` or `logs` are not held by name. Held files are not deleted or moved. Each is written to the agent's log once, and the agent itself gets a mail about the new ones, at most one per sync
(the count and the first few paths), because they are its own to move. Files that were held before an agent was ever told are
told to it too. When one is still held a day after the agent was told, this computer's
[Steward](STEWARD.md) gets a card about it, once. A locked-down or switched-off agent is not asked: the Steward gets the card at once. The owner hears only of a held secret, and of files neither the agent nor a Steward could be told about.

## When a push or a save fails

Most failures are over in a minute (a restart, a network that was away), so nobody is told until one has lasted **30 minutes
without a success**. Then the [Steward](STEWARD.md#housekeeping-it-is-told-of) gets a card. The owner is told when there is no
Steward (or it is switched off, or the card could not be written), and when it **still fails a day after** the Steward was
told, because memory that is not backed up is then really at risk. A secret in a commit goes to the owner at once.
A message that could not be sent does not count: it is tried again, at most every ten minutes.

A conflict with the remote that nobody has settled counts as a failed push too: the agent is asked to settle it, and may be stopped or busy.

**When in doubt, somebody is told.** Who was told is kept in small files in the agent's state folder. One that is empty, damaged or from the
future (the clock was set back) counts as "nobody was told yet". When such a file cannot be written (a full disk), the owner is told anyway, and again about
once an hour, because nothing can remember that they were.

**A secret waits for you.** A held secret, and one that an edit to a tracked file takes into git, stays to be told until a message to the owner went out,
also when the file is gone by then. The edit's is written down before the commit; when that is not possible, nothing is committed and it counts as a
failed save. After the update that brings this, secrets that were held already are told once more.
The rest of the sync carries on. Files git already tracks keep syncing their edits, and a file moved to a new path (same content as a
tracked file that went missing in the same sync) is committed as the move, except when it takes a secret's name on the way (`.env.example` to `.env`). When the new copy of a moved file is held (git sees the move, or the content or the file name is the same), the old one is kept on the remote too until you resolve it, for a day at most; listing the old path in `.brain-allow` ends it at once. A note moved, renamed and edited in one go is not recognised: its old copy leaves the newest version, and git history keeps it.
When several agents share the repository, a shared note moved into one agent's folder and held there keeps its old copy only in that agent's syncs: another agent's sync can commit the deletion. `history/` (below) is its
own opt-in and is never held.

The rules are applied twice. First to the untracked files on disk, so that a big file or a secret is never even staged.
Then, for secrets, by one gate right before the commit ([src/brain/commit-gate.ts](https://github.com/seeyourai/seeyourai/blob/main/src/brain/commit-gate.ts)):
it reads what git would store, whoever staged it and whenever. A new secret is taken out of git's index (the file on disk
stays as it is), a tracked link replaced by a plain file counts as new, and so does a staged file over 5 MB, which is
too big to look inside. The finished commit is compared with what the gate saw: if a git hook or the agent slipped a secret
in at that moment, the commit is taken back. If the gate cannot do its work, nothing is committed, it counts as a [failed save](#when-a-push-or-a-save-fails),
and the next tick tries again. A rebase of the sync's own that was cut short (the
computer went off) is taken back by the next sync, unless something was changed or committed in it since. While any other merge or rebase is unfinished the sync does nothing at all;
that too is a failed save once it has lasted 30 minutes, and the message says how to finish it (`git rebase --continue` or
`git merge --continue`). So is git being unable to stage or commit.

A commit can only be taken back while it is the last one. If another landed on top of one that holds a secret, the owner is
told, and no agent in that repository pushes anything until the secret is out of the history. To get it out, take the file
out of that commit (`git rebase -i`, or `git reset --soft` to the commit before it and commit again without the file); the
next sync then pushes. For a false alarm, delete `.git/seeyourai-do-not-push`.

**No file on disk is lost to a rebase.** Git's own autostash deletes an uncommitted file that stands where a tracked file or
folder was (a folder `keys/` replaced by a file `keys`). The sync looks for those first, and then merges the remote's
commits instead, which does not touch them. When that is not possible either (a git older than 2.38, or the remote has a file in
that very place) it does not push, tries again on the next tick, and counts it as a [failed push](#when-a-push-or-a-save-fails).

**Secrets** are held by name: `.env` and `.env.*` (not `.env.example`, `.env.sample`, `.env.template`), `<name>.env` (not `example.env` and the like),
private keys and key stores (`*.pem`, `*.p12`, `*.pfx`, `*.key`, `*.keystore`, `*.jks`, `*.ppk`,
`id_rsa`, `id_ed25519` and the like, not `*.pub`), a browser profile's cookie and login databases, and
sign-in files such as `auth.json`. A new text file of up to 5 MB is also held when it contains a
provider's own token shape, a password hash or a private key block; the message says which kind, never
the value. This is a short list of sure patterns, not a guarantee. An edit to a file git **already
tracks** is committed all the same, and if it adds such a secret the owner gets a loud warning. Commits
the agent makes itself are not checked.

```
seeyourai agent brain-check [agent]   # what is being held back, and where to move it
```

To keep one on purpose, list it in `.brain-allow` in the agent's folder, one pattern per line
(`#` for comments): `docs/diagram.png`, `*.png`, `assets/`. For a file in a shared folder the
path is the one from the repository's root (`shared/diagram.png`). Anything in `.gitignore` is never
committed either.

A memory index (`memory/MEMORY.md`, `memory/index-<topic>.md`) is committed like any file. When you accept a note that
`.gitignore` leaves out or git-crypt encrypts, and the index is not kept private the same way, its line there says only
`private note`. The note's name still shows. Lines already in an index are not changed.

## Keep the conversations too (opt-in)

Off by default. With `HISTORY_TO_REPO=on` in the agent's `.env`, the agent's channels write its
conversations straight into `<BOT_DIR>/history/`, and autosync commits and pushes them with
the rest of the agent's folder. They are stored there, not copied there: the Chat view reads
the agent's threads from the same files.

```
seeyourai agent config mybot set HISTORY_TO_REPO=on
seeyourai agent restart mybot
```

It takes effect when the agent restarts (all its channels together). On that restart the agent's
existing chat threads are brought into `history/web/` once, so the Chat view keeps them;
the old folder is left as it was. Turned off again, the Chat view goes back to that old
folder, without what was said while it was on (that stays in `history/`).

```
history/web/<thread>.jsonl          chat and Talk threads, the Chat view's own files
history/mail/<conversation>.jsonl   mail the agent sent and was delivered
history/telegram/<chat_id>.jsonl    Telegram messages in and out
history/attachments/<sha256>.<ext>  photos and files, each content once
```

One JSON object per line. Each channel keeps its own shape: web lines are the Chat view's
(`direction`, `text`, `ts`, `id`, reactions), mail lines are the mail record (`from`, `to`,
`subject`, `body`, `conversation_id`, …), and Telegram lines are Telegram's own message
(`message_id`, `chat`, `from`, `date`, `text` or `caption`, `own_words` on a message in: `no` when it was forwarded or holds a quote or code, `reply_to_message`, `photo` /
`document` / … metadata, and `edit_date` for an edit), written by the Telegram channel as
messages arrive and as the agent sends or edits them.

A line that carried files lists them as `attachments`: name, size, `sha256` and, when it was
copied, `file` (its path under `history/`). The same bytes sent twice are one file. A file over
10 MB is not copied; its line keeps the name, size and sha256 only. A Telegram document the agent
never downloaded is not copied either (its Telegram metadata is on the line).

Every text field of every line goes through a secret scan before it is written, with no off
switch: the values of every `.env` key named like `*TOKEN*`, `*SECRET*`, `*PASSWORD*` or `*KEY*`,
in this agent's `.env`, in every other agent's and in the host `config` (so an agent cannot be handed
another agent's key), become `[secret: OPENAI_API_KEY]`, naming the variable so the agent knows
which one to use from its environment; common token formats become `[redacted: GitHub token]`
and the like, `NAME=value` secrets keep `NAME=[redacted]`, and passwords in URLs and
private-key blocks are masked too. A line that changed is marked `"redacted": true`. Because
the web store is these files, a secret pasted into the Chat view reaches the agent masked too: give an agent its secrets in its
`.env`, not in chat.

**Pictures and files cannot be scanned.** A screenshot of a password, a photo of a card or a
PDF with an account number goes into the repo as it is, and the text scan is a pattern list,
not a guarantee. Keep the repo private, and **leave `HISTORY_TO_REPO` off for any agent whose
chats must not be in git.**

Writes hold the same repo lock autosync commits under, and a line is appended whole or not at
all, so a commit never takes half a message. For Telegram and mail the copy is beside delivery,
never on its path: if writing fails (a full disk, say) the channel logs it and the message is
delivered anyway. If `history/` is in the repo's `.gitignore`, the files stay on disk and are
not pushed.

## Single instance = essentially no conflicts

If you run **one** agent instance (the norm), there's a single writer, so pushes
almost never collide and the rebase path rarely triggers. The conflict machinery
below is a safety net for the occasional **second writer** — e.g. a backup/cloud
session you start when the main box is offline (see below).

## When git can't auto-merge

Rebase resolves anything except the **same lines edited on both sides**. The dumb
cron must never *guess* a semantic merge — a wrong silent merge on the main branch
is worse than stopping. So on a true conflict, autosync:

1. aborts the rebase (working tree left clean), and
2. drops `.watchdog/RECONCILE_NEEDED`.

Then the reconcile check (also on the tick) injects a
one-shot prompt into the **live agent session**, which *can* do a real semantic
merge: it re-runs the rebase, resolves conflicted files by understanding both
sides' intent (a brain repo is mostly prose — usually keep/merge both), pushes,
clears the flags, and notifies you with a summary so a human stays the backstop.

While a reconcile is in flight (`.watchdog/RECONCILE_INPROGRESS`), autosync skips
its tick so the agent owns the working tree — no git race.

## Backup / second-machine sessions

Because the brain is just a git repo, you can run a backup session elsewhere (the
Claude Code app/web, or another box) when the main instance is down. The rule is
**single-writer at a time**: don't run two live instances pushing to the same
branch simultaneously. If you do briefly overlap, the rebase + reconcile path
above converges them — non-overlapping edits merge automatically; only same-line
edits pause for the agent to resolve.

If the brain is git-crypt encrypted (recommended for a personal brain — see [PRIVACY.md](PRIVACY.md)),
any backup machine also needs the key to read anything.

**A brain with several agents: say which agent it is.** Each agent has its own folder, and the top of the repository has no
instructions, so a session opened there starts as nobody, with no memory. Open the session in the agent's folder, or, where you
can only open the whole repository (a cloud session), paste this as the first message, with your agent's name:

```
You are my agent helperbot, in a backup session. Read helperbot/CLAUDE.md, helperbot/memory/MEMORY.md
and shared/memory/MEMORY.md, and act as helperbot from here on. Commit and push after every change.
```

Name the instructions file that is really in git: `AGENTS.md` for a newer agent, `CLAUDE.md` for an older one
(`git ls-files helperbot`). A generated `AGENTS.md` is not committed. Leave out `shared/memory/` if your brain has none.

A backup session has the files and nothing else: no schedules, no Telegram or dashboard chat, no mail from other agents, and
git-crypt files stay unreadable without the key. Do not put a `CLAUDE.md` at the top of the repository to fix this: Claude
Code also loads the files in parent folders, so every agent would load it at every start.

## State files (all under `.watchdog/`, gitignored)

| File | Meaning |
|---|---|
| `harness.log` | the agent's log: watchdog, sync and schedule lines (`seeyourai agent logs <agent>`) |
| `SAVE_FAILED` | changes are not being committed: git cannot be read or refuses, or a merge or rebase is unfinished |
| `PUSH_FAILED` | commits are not reaching the remote |
| `HAD_REMOTE`, `NO_REMOTE` | it has had an `origin`; it never had one, and the log said so |
| `RECONCILE_NEEDED` | a conflict was flagged for the agent to resolve |
| `RECONCILE_INPROGRESS` | the agent is resolving it now (autosync stands down) |
