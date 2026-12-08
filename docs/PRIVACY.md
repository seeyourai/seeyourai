# Privacy — keeping your brain private

The harness is public code with no data. **Your agent's brain is different** — it's
personal info, schedules, notes, maybe finances. Treat it accordingly.

## Two boundaries

1. **Private repo** — your agent repo must be a **private** GitHub repo. This is the
   primary control: only you (and collaborators you invite) can see it.
2. **git-crypt** — encrypt the contents so that even if the private repo *leaks*
   (stolen laptop clone, a rogue collaborator, an accidental public flip, a
   provider breach), the data is ciphertext. Git history is forever, so this is
   worth doing.

Private-alone protects against casual exposure; git-crypt protects against a leak.
For a personal brain, do both.

## Encrypt the whole brain (recommended)

Encrypt everything except a README signpost. Use
[`examples/config/gitattributes-encrypt-all.example`](https://github.com/seeyourai/seeyourai/blob/main/examples/config/gitattributes-encrypt-all.example).

**What you keep:** locally — on any machine holding the key — `git diff`,
`git log -p`, `git show`, and `git blame` all show **plaintext**. git-crypt
installs a `diff=git-crypt` filter that decrypts transparently for display, and
your working tree is always plaintext, so the agent reads files normally.

**What you give up:** on github.com the files are opaque blobs ("Binary files
differ") — no browsing, no rendering, no PR diffs. That's fine: the remote is a
pure encrypted backup, and you'd never want to read that data on the GitHub
website anyway.

### How strong is it, really?

The cipher is **AES-256 in CTR mode** — no known practical break, and git-crypt
is written by a respected security engineer (AGWA). The weaknesses are *not*
attacks on the math; they're inherent, documented properties:

- **Deterministic encryption** (required so git can tell when a file changed):
  identical files/versions produce identical ciphertext, so a leak reveals only
  *whether two files are the same*. That's the sole content-level leak.
- **Metadata stays in the clear:** filenames, directory structure, file sizes,
  commit messages, and *when* files changed are all visible. Contents are
  encrypted; the skeleton and timeline are not. → **Keep sensitive info out of
  filenames and commit messages.**
- **The real risk is operator error, not cryptanalysis:** a wrong/incomplete
  `.gitattributes`, or a file added before it's covered, silently pushes in
  **plaintext**. And the working tree is always plaintext on unlocked machines,
  so machine security matters.

**Verify, don't trust:** after setup and periodically, run `git-crypt status` to
confirm which files are actually encrypted, and spot-check that a file looks like
a binary blob on GitHub. This catches the `.gitattributes` footgun before it
leaks anything.

### Alternative — encrypt only a vault/

If you'd rather keep most of the brain browsable on GitHub and encrypt just the
crown jewels (finances, passwords, IDs), use
[`examples/config/gitattributes-vault.example`](https://github.com/seeyourai/seeyourai/blob/main/examples/config/gitattributes-vault.example)
and put sensitive files under `vault/`.

## Setup (whole-repo, from the FIRST commit)

> ⚠️ Set this up **before** committing sensitive content. git-crypt only encrypts
> files committed *after* it's configured — retrofitting does **not** scrub what's
> already in history. If you started in plaintext, the clean fix is a fresh repo.

```bash
# In your (empty) private agent repo:
brew install git-crypt          # or: apt-get install git-crypt
git-crypt init
cp <harness>/examples/config/gitattributes-encrypt-all.example .gitattributes
git add .gitattributes && git commit -m "Encrypt brain with git-crypt"

# Export the key and back it up somewhere safe (NOT in this repo):
git-crypt export-key ~/bot-brain.key
```

On another machine that should decrypt (e.g. a backup box), unlock with the key:

```bash
git clone <private-repo> && cd <repo>
git-crypt unlock ~/bot-brain.key
```

You can also add GPG recipients (`git-crypt add-gpg-user <key-id>`) instead of a
shared symmetric key.

## Key management — don't lose the key

The key **is** the brain. Lose it and the GitHub copy is unrecoverable ciphertext.

- Back the exported key up in a password manager or an encrypted drive.
- Any machine that runs the agent, or that you'd run a **backup/cloud session** on,
  needs the key — otherwise the session opens to a wall of ciphertext.
- Never commit the key. Never put it in `memory/`.

## Secrets are separate

Even inside an encrypted repo, **live secrets don't belong in git.** A bot token,
API key, or password should live in a file **outside** the repo (the
agent's declaration, `~/.seeyourai/bots/<name>.env`, chmod 600, is one). Encryption
protects data at rest; keeping secrets out of git protects against the key or a
working-tree clone leaking an active credential.
