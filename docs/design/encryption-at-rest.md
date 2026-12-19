# Encryption at rest: the whole brain, wherever it goes

Status: design. Nothing here is built. Security-sensitive: a change that follows it needs a second review.

## Threat model in one line

**Only someone who can run programs as the owner on a running computer that holds the key can read
the brain; every copy that leaves such a computer (the git remote, a backup, an exported folder) is
ciphertext, and opening it needs that computer or the owner's recovery key.**

What that line cannot cover is listed plainly in [what it does not protect](#what-it-does-not-protect).

## The problem

A brain is the most valuable thing an owner has in seeyourai: instructions, memory, boards, skills, the
owner profile and, with `HISTORY_TO_REPO=on`, every conversation. Today it leaves the computer in plain
text in three ways:

1. **The git remote.** Autosync commits and pushes the brain every minute. Whoever can read the remote
   (the git host, a leaked token, a fork, a mistaken "public" switch) reads everything, including all
   of its history.
2. **Backups.** `seeyourai backup` writes a `.tar.gz` that holds tokens and sign-in files, readable by
   its owner only on this disk, but plain text once it is copied to object storage (S3 or similar), a
   USB drive or another computer.
3. **Copies.** A brain folder or seeyourai home copied by hand, synced by a cloud folder, or kept in an
   unencrypted disk backup.

The only protection today is git-crypt ([PRIVACY](../PRIVACY.md)), which the owner installs, sets up and
keeps a key for by hand. Most owners never will, and even set up it leaves file names, commit messages
and the shape of the brain readable on the remote.

What we want:

1. **Zero setup.** A key is made when seeyourai is installed (or updated). Nothing is asked except that
   the owner saves one recovery key in their password manager.
2. **The key lives in the operating system's keychain**, never in the brain, never in git, a chat, a
   mail or a log.
3. **Everything that leaves the running computer is ciphertext**: every push to the remote, every
   backup, every export. Backups are made from ciphertext, never by encrypting a plain copy later.
4. **Nothing changes for the people using it.** Agents read and write the brain as plain files, the
   signed-in owner's dashboard shows everything, diffs and merges work as today.
5. **Message bodies are sealed on the local disk too**, so a copied seeyourai home, an old disk or a
   cloud-synced folder does not hold conversations in plain text.
6. **Recovery is one key** the owner saves once. Lose every computer and that key, and the data is gone
   by design.

And later, a **Mark sensitive** button: a message the agent never sees and that only the signed-in owner
can open (see [the last part](#later-mark-sensitive)).

## The shape of the answer

```
   running computer (trusted)                    anywhere else (untrusted)
 ┌──────────────────────────────┐
 │ brain working copy  (plain)  │   push   ┌──────────────────────────────────┐
 │ brain .git history  (plain)  │ ───────▶ │ git remote: sealed packs +        │
 │ agents read/write files      │ ◀─────── │ an authenticated, sealed manifest │
 │                              │  fetch   └──────────────────────────────────┘
 │ message stores (sealed lines)│
 │ keyring in the OS keychain   │  backup  ┌──────────────────────────────────┐
 │                              │ ───────▶ │ backup.tar.age, sealed brain store│
 └──────────────────────────────┘          │ (a folder, a drive, S3 …)         │
                                           └──────────────────────────────────┘
```

- **On the running computer the brain is plain**: agents need it that way, and git diffs, merges,
  autosync, the Growth timeline and brain changes keep working unchanged. Its protection on the disk is
  full-disk encryption (FileVault, LUKS), which `doctor` checks.
- **At the boundary, everything is sealed by seeyourai itself**: a built-in git remote helper for pushes
  and fetches, and a sealed archive for backups.
- **Message stores are sealed line by line** on the local disk too (as in the first version of this
  design), because they are the largest and most often copied body of sensitive text.

## Sealing the git remote: two ways compared

Both keep the working copy plain for running agents. They differ in where the ciphertext starts.

### A. A clean/smudge filter (the git-crypt way)

Git runs a "clean" filter on every file as it enters the repository and a "smudge" filter as it leaves
it, so the objects in `.git` and on the remote are ciphertext while the working copy is plain.

- **Encryption has to be deterministic.** Git decides whether a file changed by hashing what clean
  produces; a random nonce would make every file look changed on every `git status`. git-crypt derives
  the nonce from a MAC of the content. We would need a deterministic AEAD (AES-SIV or AES-GCM-SIV),
  which Bun's `node:crypto` does not offer, so a JavaScript library or our own construction. And
  deterministic encryption shows which files are equal, across files and across versions.
- **It leaks the shape of the brain.** File and folder names, how many files, their sizes, every commit
  message, author, time and branch name stay readable on the remote. In a brain the names are content
  (`memory/<topic of a fact>.md`, `agents/<id>/`, board card titles in file names) and autosync's commit
  messages name what changed.
- **Diffs and history need the key in every process.** `git diff`, `git log -p` and everything we
  build on history (Growth timeline, brain changes, the own-edits baseline) see binary unless a textconv
  driver is configured in that clone. A clone without it shows noise.
- **Merges break.** A three-way merge of two ciphertext blobs always conflicts. Autosync's
  `rebase --autostash` would need a custom merge driver that decrypts, merges and re-encrypts, in every
  clone; a missing driver turns every concurrent edit into a reconcile.
- **Append-only files grow badly.** Each version of a file is a new, incompressible blob. A thread file
  that gets a line a minute stores a whole new copy each commit: size grows with the square of its length.
- **It fails open.** A clone where the filter is not configured, or a file added before
  `.gitattributes` named it, is committed in plain text, silently. This is git-crypt's best-known trap.
- **What it gives:** per-file granularity (encrypt only `vault/`) and a remote whose web view still
  shows the tree.

### B. A sealed remote (local repository plain, only ciphertext pushed)

The brain's remote URL becomes `seeyourai::<backing url>`. Git then hands every push and fetch to a
**remote helper** that seeyourai installs (`git-remote-seeyourai`, a link to the `seeyourai` binary in
`<home>/bin`). The model is the one `git-remote-gcrypt` has used for years, with our keys and formats.

- **Push:** the helper asks git for a pack of the objects the remote does not have yet
  (`git pack-objects`, delta-compressed as usual), seals it, adds it to the backing store, and writes a
  new manifest (refs, the list of packs, a counter).
- **Fetch:** the helper reads and checks the manifest, downloads the packs it has not seen, opens them
  and gives them to git (`git index-pack`). Git then merges or rebases **locally, on plain objects,
  exactly as today**.
- **What the remote holds:** one branch with a manifest file and `packs/<random id>`, all ciphertext.
  No file names, no commit messages, no refs of the brain, no sizes of single files.

| | A. clean/smudge | B. sealed remote |
| --- | --- | --- |
| Remote shows file names, commit messages, structure | yes | no (pack sizes and push times only) |
| Local diffs, `git log -p`, Growth timeline, brain changes | need a driver in every clone | unchanged |
| Merges and autosync's rebase | need a merge driver; ciphertext conflicts | unchanged, merges happen on plain objects |
| Append-only files (threads) on the remote | whole file re-encrypted per commit | delta-compressed packs, then sealed |
| Fails open (plain text pushed by mistake) | yes, when a clone lacks the filter | no: without the helper git cannot push to a `seeyourai::` URL at all |
| Several computers sharing one brain | every clone needs the filter, the driver and the key | every computer needs the key; nothing else changes |
| Works with any storage, not only a git host | no | yes: the same format in a folder, a drive, object storage |
| Browse the brain on the git host's website | yes (names only) | no; the dashboard is where it is browsed |
| Code we own | filters, diff and merge drivers, deterministic AEAD | the helper (list, fetch, push), manifest, repack |

**Recommendation: B, the sealed remote.** It hides far more, it cannot leak by mistake, and it leaves
everything git does on the running computer alone, which is where the framework's own features live. The
price is that the git host becomes a dumb encrypted store: no web view of the brain, no pull requests
against it. The brain is browsed in the dashboard, and collaboration between people already goes
through external trackers, not through a shared brain.

Pushing only encrypted **bundles** (`git bundle create` since the last push, sealed, uploaded as a file)
is the same idea done by hand. The helper is that, done properly: git drives it, so autosync,
`watchdogSyncRepo`, a hand `git pull` and a new clone all use it without knowing.

### How the sealed remote works

**Backing store.** A normal private git repository (the first target) or a plain folder (a mounted
drive, a cloud-synced folder; also how an owner sends it to object storage with any tool they like). In
a git backing repository the helper keeps one branch, `sealed`, whose single commit has no parent and
holds `manifest`, `packs/` and `keyring` (the keyring sealed to the recovery recipient, so the
recovery key alone can rebuild a computer); each push replaces it with `--force-with-lease` (compare-and-swap on the
previous commit), so the host's normal "rejected, fetch first" is the race guard, as it is for autosync
today. Its local copy lives under `refs/seeyourai/sealed/*` in the brain's own repository (no second
repository on disk).

**Manifest.** `{ format, counter, previous: <hash of the last manifest>, writer: <computer id>,
refs: { branch: commit id }, packs: [{ id, sha256, kid }] }`, sealed with age (below), followed by two
HMAC-SHA256 tags over the ciphertext: one under a key derived from the keyring, one under a key derived
from the recovery key. **age alone is not enough here:** anyone who knows a public recipient can write a
valid age file, so the tags are what stop a git host (or anyone with write access to it) from forging a
manifest or splicing in a pack. Packs are named in the manifest by their sha256, so the manifest's tag
covers them.

**Rollback.** Each computer remembers the highest `counter` it has seen for each remote (in `.git`,
never pushed). A manifest with a lower counter, or one whose `previous` does not chain, is refused and
reported; the host cannot quietly serve an old brain or drop a computer's push. A host can still delete
everything or stop answering: that is availability, which backups cover, not secrecy.

**Repack.** Every push adds a small pack; autosync can push a thousand times a day. When there are more
than about 64 packs, the next push writes one consolidated pack and a manifest that lists only it. Old
packs drop out of the backing branch and the host collects them in time.

**Several computers.** Each computer has a plain local clone and the same keyring (by
[approval](#a-second-computer)). Fetches bring sealed packs; git merges locally; a conflict follows the
reconcile path in [Sync](../SYNC.md) exactly as today. Two computers pushing at once: one wins the
compare-and-swap, the other fetches and retries.

**Failing closed.** If the key cannot be read, the helper refuses to push and says why; nothing is ever
pushed in plain text. An older seeyourai, or a plain git without the helper on the path, cannot talk to
a `seeyourai::` URL at all. Once a brain is sealed (`.seeyourai/sealed` at the brain root, committed),
autosync refuses to push to any remote that is not a `seeyourai::` URL, so an `origin` changed by hand
fails loudly instead of leaking.

**What the remote still shows:** that a repository exists and its name (name it neutrally), how many
packs and how big, and when pushes happened (so when agents were busy).

## Backups are made from ciphertext

`seeyourai backup` keeps what it carries and how (see `src/lib/system/backup.ts`), and changes two
things:

- **The archive is sealed as it is written:** the tar stream goes straight through age into
  `seeyourai-backup-<time>.tar.age`, sealed to the owner's recipient and the recovery recipient. No plain
  archive is ever on disk. The working copy the backup is staged from already holds sealed message stores.
- **Brains travel as their sealed store.** Today a brain with a git remote is listed (path, remote,
  head) and not carried. With `--with-brains`, the backup also carries each brain's sealed store (the
  manifest and packs as pushed), never its plain working copy. A brain with no git at all is packed
  (`git` is not required: its files go into the sealed archive like any other).

**Taking it elsewhere:** `seeyourai backup --to <folder>` writes the sealed archive and sealed brain
stores to a folder; copying that folder to S3 or anywhere else needs no trust in where it goes.
**Restore** (`seeyourai restore <file>`) opens with the keyring when this computer has it, else asks for
the recovery key. Because the format is age, **the recovery key opens a backup with the stock `age`
command too**, without seeyourai; the record format inside is documented, so the owner's data stays
theirs even if they stop using seeyourai.

Earlier plain backups in `<home>/backups/` are listed by the migration and deleted only with the owner's
yes.

## Message stores sealed on the local disk

As in the first version of this design, everything the framework writes that holds what people said is
sealed **line by line** on the local disk, so the plain working copy of the brain is not the only
protection for the most sensitive and most copied text.

| Store | Where | In the brain? |
| --- | --- | --- |
| Web chat and Talk threads (+ monthly archives and their `.meta.json` titles) | `<home>/channels/<agent>/web/threads/` | no |
| The same with `HISTORY_TO_REPO=on`; mail and Telegram history | `<brain>/agents/<id>/history/{web,mail,telegram}/` | yes |
| Attachments | `<home>/channels/<agent>/web/attachments/`, `<brain>/…/history/attachments/` | both |
| Agent mail | `<home>/mail/<agent>/{inbox,seen,sent,failed}/*.json` | no |
| Telegram log and downloads (agents not on Claude Code) | the Telegram channel's state folder | no |
| Buzz messages | `<home>/buzz/agents/<agent>/` | no |
| Job and clone event streams, job inbox | `<home>/jobs/` | no (second phase) |
| Talk journal and talk log | `<brain>/…/memory/talk-*.md`, `memory/talk-log/` | yes (stay plain: the agent reads them with its own tools; covered by the sealed remote) |

The build re-checks this list with a search for every writer of these folders, and a guard test fails on
any plain `text`, `body`, `subject` or `caption` field in a sealed store.

**Record format.** Each line keeps the few fields code routes and orders by, and seals the rest:

```
{"ts":"2026-12-17T14:00:00.000Z","id":"m-7f3a","dir":"in","enc":"v1.3c9e01ab.<base64url(nonce || ciphertext || tag)>"}
```

- **AES-256-GCM** from `node:crypto`, random 96-bit nonce, 128-bit tag, sub-keys from HKDF-SHA256 (one
  for records, one for files, one for file names).
- **Clear fields** per store are only what routing, counting, the monthly roll and the history index
  need: web `ts`, `id`, `dir` and, for a line that changes another, its kind and target id; mail `id`,
  `from`, `to`, `ts`, `conversationId`; Telegram `ts`, `dir`, `id`. Everything typed by a person is
  sealed, titles included.
- **Bound to where it belongs:** the additional data is `seeyourai-record-v1`, the key id, a stream id
  (`<agent id>/<channel>/<conversation>`, not a path, so rolls and `HISTORY_TO_REPO` moves keep working)
  and the clear fields. A line moved, or with its time or id changed, fails to open.
- **Padded** to a multiple of 64 bytes. **Mixed files are normal**: a line without `enc` is read as it
  is, which makes migration and rollback safe.
- **Records, not whole files**, so appends stay appends, old lines stay byte-identical (git deltas and
  the sealed remote's packs stay small), and autosync's rebase works line by line. `importWebThreads`
  compares message ids after opening instead of raw lines (two seals of one line differ).
- **Binary files** are sealed whole (`SYA1` magic, key id, nonce, ciphertext, tag); attachment names
  become `HMAC(name sub-key, bytes)` with no extension, so dedupe still works but nobody can test whether
  a known file was sent. The original name and type move into the sealed line that refers to it.

**Where it happens:** one module, `src/lib/crypto/`, used by the writers (`History`,
`appendThreadLine`, `logTelegramLine`, mail delivery) and by the readers that show or use content
(thread readers, the full-history timeline, chat search, `recent-chat.ts`, the job package builder, the
mail channel before it hands mail to the agent). Readers that only count or route need no change. The
secret scan in `History` still runs first, on plain text. The dashboard gets plain text from the daemon
over the signed-in session; the key never goes to a browser.

**When the key cannot be read** (macOS keeps the login keychain locked over SSH; a Linux keyring may be
locked): a writer asks the daemon to seal the line for it (a seal-only call that never returns plain
text or the key); with no daemon either, it holds the line in memory and retries, and `doctor` and the
dashboard say why. **It never writes plain text.**

## The keys

**One keyring per owner**, shared by every agent and brain on the owner's computers (they all run as the
same user, so separate keys would separate nothing). It holds:

| Key | What it does | Where it is |
| --- | --- | --- |
| Record keys (32 random bytes each, with an 8-hex id) | seal and open message lines and files on the local disk | the keyring |
| The owner identity (an age X25519 key pair) | everything that leaves the computer is sealed to its public half | the keyring |
| The recovery identity (an age X25519 key pair) | everything that leaves the computer is also sealed to its public half; its secret half is the recovery key | its secret is shown to the owner once and kept in the keyring so a signed-in owner can see it again |
| MAC keys | authenticate manifests | derived (HKDF) from the owner identity and from the recovery identity |

**Where the keyring is stored** (unchanged from the first version):

- **macOS: the login keychain**, a generic password (service `ai.seeyour.keyring`), read and written
  through `/usr/bin/security` with the secret on standard input, never on a command line. The item
  trusts that Apple-signed tool, so no prompt ever blocks a background agent. The honest cost: any
  program running as the user can read it the same way, which is the malware case this design does not
  cover anyway. What it buys: the key is not a file in the home or the brain, and the keychain is itself
  encrypted with the login password.
- **Linux with a Secret Service** (GNOME Keyring, KWallet): the same item through `secret-tool`.
- **Linux without one** (most servers): `<home>/keys/keyring`, mode 0600, in a 0700 folder. A copy of the
  brain, the remote or a backup is still safe; a copy of the whole home with the key file is not, and
  `doctor` says so.

Only framework processes read it (daemon, channel servers, tick, CLI, the remote helper). It is never in
an agent's environment, a log, an error message or a browser.

**Why age for everything that leaves the computer, and AES-GCM for local lines.** Lines are sealed on
every message, so they use native AES-256-GCM (measured below in microseconds). Anything that leaves the
computer (manifests, packs, backups, key transfers) uses the [age](https://age-encryption.org) format
(the `age-encryption` package by age's author, on audited `@noble` libraries, pinned): it seals one file
to several recipients (the owner and the recovery key), streams large files in authenticated chunks, and
is opened by the stock `age` command, so the recovery key works with or without seeyourai. age's payload
cipher is ChaCha20-Poly1305, which Bun's `node:crypto` lacks, so it runs in JavaScript (see
[performance](#performance)). Nothing is hand-rolled: AES-GCM, HKDF, HMAC and age are used as they are.

## Setup and the recovery key

**At install** (or the update that ships this), seeyourai makes the keyring, including the recovery
identity. Nothing is asked.

**The recovery key is shown once at setup**: on the first owner sign-in to the dashboard (or at the end
of the install in a terminal, for a computer with no dashboard yet). It is an age secret key, one line
beginning `AGE-SECRET-KEY-1`, with a copy button and: "Save this in your password manager. It is the only
way back to your brain if every computer that has it is lost." The owner then **pastes it back once** to
show it was saved; until then the dashboard keeps a "Save your recovery key" banner and `doctor` warns.

**Seeing it again:** only from a signed-in owner session in the dashboard, with a fresh sign-in (passkey
or PIN, the same proof as adding a passkey). Never from an agent, never through the CLI by an agent,
never in a log, a mail or a chat. Showing it is recorded in the dashboard's security events.

**A new recovery key** (it may have leaked): Settings, as Owner with a fresh sign-in. Every sealed store
this computer can reach is re-sealed to the new recovery recipient (the next push writes a new
manifest, `keyring` and one consolidated pack; new backups), and the dashboard says plainly that **copies made earlier stay openable with the old
recovery key**: old backups the owner keeps elsewhere and the remote's already-collected history cannot
be reached by us.

This replaces "reuse the sign-in recovery code" from the first version: sign-in and data recovery are
separate things with separate lifetimes, and an age key can open the data without seeyourai.

## A second computer

A second computer that runs agents from the same brain needs the same keyring. It gets it **only through
an approval the owner makes on a computer that already has it**, never by mail, chat, Telegram or a file
copied by hand. (Unchanged from the first version.)

1. On the new computer (say demo-linux), the owner, at its terminal or signed in to its dashboard as
   Owner, chooses "Get the key from another computer". demo-linux makes a one-time age identity and shows
   a 4-character code.
2. demo-linux sends the request (its one-time recipient, the code, its name) to demo-mac over the
   existing computer link. Only a computer demo-mac already lists or enrolled may ask; the route refuses
   agents and workers.
3. demo-mac's dashboard shows "demo-linux asks for the brain key, code K7P2". The owner checks the code
   and approves as Owner with a fresh sign-in.
4. demo-mac seals the keyring to the one-time recipient; demo-linux collects it once, stores it in its own
   keychain (or key file) and forgets the one-time identity.

Requests expire after 15 minutes, are single use, and are rate limited. The other way in is the recovery
key: `seeyourai keys recover` (or the dashboard's first-run screen) asks for it, opens the keyring copy
kept in the sealed remote and in backups (sealed to the recovery recipient), and stores it.

**Workers and jobs never get the key.** A job package still carries the few recent messages it needs as
plain text, opened on the primary when the package is built. Revoking a computer does not take the key
back; the docs pair revoke with rotate.

**Key rotation** (`seeyourai keys rotate`, the owner with a fresh sign-in; agents refused): a new record
key and a new owner identity become the write keys; old ones stay to read. The next push writes a
consolidated pack and manifest under the new identity; `--reseal` re-seals the local stores. The output
says what rotation cannot do: copies already taken (old packs a host kept, old backups) stay readable to
whoever has the old key.

## What it does not protect

Said honestly, in the docs and in `doctor`:

- **The running computer.** A running agent reads its brain and messages; that is its job, and it can be
  talked into things. Malware or any program running as the owner can read the keychain item, the
  daemon's memory, or just the plain working copy. Someone at the unlocked computer, or holding a
  signed-in dashboard session, sees everything.
- **The brain's working copy and local git history are plain on the disk.** Agents read files with their
  own tools, so they have to be. A powered-off or stolen computer is protected only by full-disk
  encryption; `doctor` reports whether FileVault or LUKS is on and the dashboard warns when it is off. A
  brain folder copied by hand with `cp`, or put inside a cloud-synced folder, is plain apart from its
  sealed message lines: use `seeyourai backup --to` instead, and `doctor` warns when a brain sits inside
  a known cloud-sync folder.
- **Disk backups the framework does not make.** Time Machine and similar copy the plain working copy;
  turn on their own encryption (`doctor` can say whether it is on where the system reports it).
- **Copies the framework does not own.** Claude Code, Codex, Grok and Antigravity keep their own session
  transcripts, in plain text, under the user's home.
- **The model provider.** Everything an agent reads is sent to its AI provider to be answered. Encryption
  at rest does not change that; Mark sensitive (below) is the answer for single messages.
- **Messages in transit and on other services:** Telegram, push notifications, Buzz relays.
- **Job packages** on workers (plain, for the life of the job).
- **Metadata:** that a remote exists, its name, pack sizes and push times; locally, the clear fields of
  sealed lines (times, ids, direction, mail routing).
- **The recovery key's own home.** Whoever opens the owner's password manager can open every sealed copy.
- **Plain copies made before** this was turned on: old commits on the old remote, old backups,
  file-system snapshots and freed disk blocks. See [migration](#migration-of-an-existing-brain).
- **Linux without a keyring service**, where a copy of the whole home carries the key file.
- **Losing everything:** no computer with the key and no recovery key means no one can read it, by design.

## Migration of an existing brain

**Release order**, because computers that share a brain update one at a time:

1. **Release N: read both, make keys.** Every reader understands sealed lines; the remote helper is
   installed; the keyring and recovery key are made and the recovery key is shown. Nothing changes on the
   remote yet.
2. **Release N+1: seal.** Writers seal message lines and a background pass seals existing local stores
   (resumable, idempotent, under the threads lock, a file it cannot parse is left and reported). New
   brains with a remote are sealed from their first push. Existing brains are offered the switch below,
   which waits until every computer that shares the brain (as the dashboard's peer list shows) runs N or
   newer.

**The plain git history on the remote.** The local repositories keep their plain history, which is
fine: they live on the running computers. The question is only the remote. Options:

1. **A new private remote with the full history sealed (recommended).** The owner makes an empty private
   repository (or picks a folder) and gives its URL in the dashboard. seeyourai pushes the brain's entire
   history through the helper, then checks it by fetching it back into a scratch ref inside the same
   repository and comparing every ref and object count. It commits the new URL to the old remote one last
   time, so the other computers learn it on their next fetch and switch themselves (each needs the key
   first). Then the dashboard asks the owner to **delete the old repository** on the git host (a step
   only they can take) and checks it is gone (the old URL no longer answers) before it calls the
   migration done. Nothing is lost: all history moves, sealed.
2. **The same repository, replaced.** Force-push the `sealed` branch, delete every other branch and tag.
   Quicker, but the host keeps what it keeps: unreachable objects until it collects them, cached views,
   pull request refs that cannot be deleted, forks. Offered only for an owner who cannot make a new
   repository, with that said.
3. **Seal from now on, leave the old history.** The remote keeps every earlier commit in plain text, so
   the goal is not met. Allowed only as a waiting state, with a banner that stays until 1 or 2 is done.

Rewriting history (`git filter-repo`) is no longer needed: with a sealed remote the local history can
stay as it is, and the remote is replaced rather than rewritten.

**Other plain copies.** The migration lists plain backups in `<home>/backups/` and offers to delete them
(owner's yes, one by one or all). It cannot reach copies elsewhere (S3, drives, old computers, clones on
retired machines, Time Machine) and says so, with a checklist. On the local disk, overwritten plain
message files may survive in snapshots and freed blocks; full-disk encryption is the answer for those.

**Rollback.** A release that cannot read sealed lines must not run on a sealed brain: the helper is
required to fetch at all, so an older seeyourai fails to sync instead of showing noise or pushing plain
text, and the update path brings it forward.

## Performance

Measured for this design on an Apple-silicon laptop, Bun 1.4.5, `node:crypto` AES-256-GCM, synthetic
data (no repository was measured):

| Operation | Cost |
| --- | --- |
| Seal a 300-byte line | about 1.1 µs |
| Seal 64 MiB in 64 KiB chunks | about 17 ms (roughly 4 GB/s) |

**Estimates, not measured:**

- **age in JavaScript** (ChaCha20-Poly1305 through `@noble`): we expect on the order of a hundred to a
  few hundred MB/s on the same laptop, far slower than native AES but small next to the network. A
  typical push (a few KB to a few MB) adds milliseconds; a 1 GB backup adds seconds.
- **Push and fetch:** one extra small object (the manifest) and one sealed pack per push, so about the
  same bytes on the wire as today plus a few hundred bytes. Git packs are delta-compressed before
  sealing, so append-only thread files stay cheap.
- **Size:** the remote holds about the same as today's packed repository plus a small overhead per pack
  and the brief overlap during repack. Locally, the brain's `.git` also keeps the sealed backing branch,
  so it grows by about the size of the packed repository (roughly double).
- **First seal of an existing brain:** one full pack of its history, sealed and uploaded once; minutes at
  most for a brain of a few hundred MB, mostly upload time.
- **Sealed lines** are larger (nonce, tag, base64, padding): a short message roughly doubles, a long one
  grows about 40%. Opening a 50,000-line thread costs well under 100 ms of crypto.

## Test plan

- Remote helper: push, fetch, clone, two computers pushing at once (one retries), a conflict reaching
  the reconcile path, repack, and a round trip that compares every ref and object.
- Tampering: a changed pack, a forged manifest written with only the public recipients, a manifest with
  a lower counter, a broken `previous` chain: all refused, never applied.
- Failing closed: no key, no helper, an `origin` changed by hand to a plain URL on a sealed brain: nothing
  plain is pushed.
- The bytes on the remote and in a backup contain no file name, commit message or plain line from a
  fixture brain (a guard test that greps the backing store for known strings).
- Backup: the archive opens with the keyring, with the recovery key through seeyourai, and with the stock
  `age` command and the recovery key; never with neither.
- Records: round trips per store; tampered, moved and wrong-key lines fail and show as unreadable;
  mixed files; the roll, the index, chat search and `importWebThreads` on sealed threads.
- Recovery key: shown once, re-shown only to a fresh owner sign-in, refused to agents and the CLI;
  replacing it re-seals what it can reach and says what it cannot.
- Key transfer: wrong code, expired, reused, from an agent, a worker or an unknown computer: refused.
- The keys never appear in logs, errors, an agent's environment, a backup in clear, or a job package.

## Later: Mark sensitive

A **Sensitive** switch in the chat composer, and **Mark sensitive** on a message already sent. A
sensitive message:

- **is never given to the agent.** The channel delivers a placeholder ("the owner sent a message marked
  sensitive; you cannot read it"), so it never enters the agent's context, its transcript or its
  provider.
- **opens only for the signed-in owner, in the browser.** A separate sensitive key pair (age X25519):
  its public half is on the server so anything can seal to it; its secret half is stored only wrapped by
  each owner passkey's **WebAuthn PRF** output, plus once to the recovery recipient. A message marked in
  the composer is sealed in the browser before it is sent; opening it asks for the passkey and decrypts in
  the browser. No agent and no program on the computer can open it.
- **does not stand out.** It sits inside an ordinary sealed line, so nobody holding a copy can list
  "everything that is sensitive" without the key, and even with it sees only a second seal.

Limits, said in the interface: marking a message already sent cannot take it back from the agent (or its
provider), it only re-seals the stored copy; Telegram messages cannot be marked; a browser or passkey
without PRF cannot open sensitive messages, and the button says so rather than offering a weaker
server-side path.

## Open questions for the owner

Recommended answer first.

1. **How the git remote is sealed.** Recommended: the built-in remote helper (local repository plain,
   only sealed packs and an authenticated manifest pushed). The alternative, a git-crypt-style
   clean/smudge filter, shows file names and commit messages on the remote, breaks merges and fails open.
2. **The recovery key is an age secret key**, shown once, pasted back once, re-shown only to a fresh
   owner sign-in in the dashboard. Recommended: yes, and it opens backups with the stock `age` command.
   The alternative is a shorter word list that only seeyourai can turn into a key.
3. **age (ChaCha20-Poly1305 in JavaScript) for everything that leaves the computer**, native AES-GCM for
   local lines. Recommended: yes, for the standard format and recovery without seeyourai. The
   alternative is our own chunked AES-GCM format: faster, but ours and unreadable by any other tool.
4. **Migrating the remote:** a new private repository with the whole history sealed, then the owner
   deletes the old one. Recommended: yes. The alternative is replacing the same repository by force
   push, which leaves what the host keeps.
5. **The working copy stays plain on the disk**, protected by full-disk encryption that `doctor` checks
   and the dashboard warns about. Recommended: yes. The alternative, an encrypted volume per brain
   unlocked at login, covers a hand-copied folder but adds a mount to every platform and every agent.
6. **Backing stores in the first release:** a private git repository and a plain folder (copied to S3 or
   anywhere by the owner's own tools). Recommended: yes; native object storage (S3 with conditional
   writes) comes later, with its own credentials question.
7. **Message lines stay sealed on the local disk**, with times, ids, direction and mail routing in
   clear. Recommended: yes, as in the first version. The alternative, sealing those too, hides when
   people talked at the cost of opening every line for every count.
8. **One keyring per owner, a second computer only by owner approval, and a 0600 key file on Linux
   without a keyring service.** Recommended: yes, as in the first version; binding the Linux key to the
   TPM can come later.
