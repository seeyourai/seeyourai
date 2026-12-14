# Linux workers: Claude Code's Bash sandbox under Ubuntu's AppArmor user-namespace restriction

Status: design (SYA-765). Nothing here is built yet. The self-check part ties to SYA-766.

On a Linux worker running Ubuntu 26.04, a job starts, but every Bash command it runs fails before it
starts. The worker's self-check passed anyway, because it never runs a command. This page says why the
commands fail, compares the ways to fix it, recommends one that works the same on any Linux worker, and
says how seeyourai would install it, check it, and remove it.

Example names: the worker is `demo-linux`, its account is `demo`, its home is `/home/demo`.

## How sure each claim is

Each claim is marked:

- **[verified]**: seen on a real Ubuntu 26.04 worker (kernel log, files, versions), or read in this repo.
- **[reported]**: from Anthropic's docs or upstream issue reports, as quoted in the task. Not re-read for
  this design (the job that wrote it had no network).
- **[inferred]**: how AppArmor or Claude Code most likely behaves, from how they are documented to work,
  not seen yet. Each of these has a step in the [test plan](#test-plan-on-a-real-ubuntu-2604-worker).

## The facts

| # | Fact | |
|---|------|---|
| F1 | Ubuntu 26.04, kernel 7.0 (7.0.0-48 after a reboot, same failure), AppArmor 5.0.0~beta1 with a 5.0.2 update pending. | verified |
| F2 | `kernel.apparmor_restrict_unprivileged_userns = 1` (Ubuntu's default since 23.10). | verified |
| F3 | Ubuntu ships `/etc/apparmor.d/bwrap-userns-restrict` with two profiles. `profile bwrap /usr/bin/bwrap` allows `userns`, capabilities, mounts and so on, and every program it starts gets `allow pix /** -> &bwrap//&unpriv_bwrap`, then `include if exists <local/bwrap-userns-restrict>`. `profile unpriv_bwrap` has the same broad file, network, unix, userns and mount allows, then `allow pix /** -> &unpriv_bwrap`, then `audit deny capability,`, then `include if exists <local/unpriv_bwrap>`. | verified |
| F4 | `/etc/apparmor.d/local/` has no `bwrap-userns-restrict` or `unpriv_bwrap` file. | verified |
| F5 | `bwrap` itself runs: a job gets as far as starting Claude Code's sandbox. | verified |
| F6 | During a job the kernel logs, three times in a row: `apparmor="DENIED" operation="capable" class="cap" profile="unpriv_bwrap" comm="3" capability=21 capname="sys_admin"`. The job's Bash call fails with `write /proc/self/setgroups ... nested userns is capability-restricted`. | verified |
| F7 | Claude Code is the native build: `/home/demo/.local/bin/claude` links to `/home/demo/.local/share/claude/versions/<version>`, one file per version, so its path changes on every update. | verified |
| F8 | `find / -xdev -name 'apply-seccomp*'` finds nothing: Claude Code's seccomp helper is not a file on disk. `comm="3"` in F6 means the helper was started from file descriptor 3 (a memory file, `memfd` + `fexecve`). | the search is verified; that it is a memfd is inferred from `comm="3"` |
| F9 | The helper runs inside bwrap's sandbox, creates a second (nested) user namespace, and writes `/proc/self/setgroups`; that write needs `CAP_SYS_ADMIN` in the new namespace. | the failing write and the denied capability are verified (F6); the order of steps is inferred |
| F10 | Anthropic's docs (<https://code.claude.com/docs/en/sandboxing>): with the sysctl at 1, add an AppArmor profile for `/usr/bin/bwrap` that allows `userns`. | reported |
| F11 | Upstream reports of the same failure: github.com/anthropics/claude-code/issues/43454; claudeissues.com 56345, 87680, 93130, 89478, 81799. 81799 says setgroups fails with EPERM unless `allowAllUnixSockets: true` (Claude Code 2.1.220). | reported |
| F12 | The worker writes the job's Claude Code settings with `sandbox.enabled`, `failIfUnavailable: true` and `allowUnsandboxedCommands: false` (`src/lib/jobs/job-command.ts`, `jobSettings`), so a job never falls back to running unsandboxed. | verified (repo) |
| F13 | The worker builds the job's environment itself, PATH included (`jobEnv` in `src/lib/jobs/job-command.ts`). | verified (repo) |
| F14 | The worker's own git packing uses `/usr/bin/bwrap --unshare-all` with one user namespace (`src/lib/jobs/job-sandbox.ts`), which works under Ubuntu's profile. | verified (repo + F5) |
| F15 | Claude Code finds `bwrap` by looking it up on PATH. | inferred: test T1 decides it |

## 1. Root cause

1. With F2 on, an unconfined program can't create a user namespace that has capabilities in it.
   Only programs with an AppArmor profile that says `userns` can.
2. `/usr/bin/bwrap` has such a profile (F3), so bwrap can create its sandbox (F5). But Ubuntu made bwrap
   safe to leave open for everyone: everything bwrap starts is put in the stack `bwrap//&unpriv_bwrap`,
   and `unpriv_bwrap` denies every capability (`audit deny capability`). Both halves of a stack must allow
   an action, so the deny always wins, and the stack follows every later program (`pix /** -> &unpriv_bwrap`).
3. Claude Code's Linux sandbox does more than one bwrap. Inside it, it runs a seccomp helper (the
   upstream reports call it `apply-seccomp`) that creates a second user namespace and writes
   `/proc/self/setgroups`. That needs `CAP_SYS_ADMIN` in the new namespace. The helper runs as a child of
   bwrap, so it is in the `unpriv_bwrap` stack, and AppArmor refuses the capability (F6). The helper fails,
   so the Bash call fails, every time.
4. The self-check job only asks the model to answer "PONG". It never runs Bash, so it passed (SYA-766).

Ubuntu's profile isn't broken; it does exactly what it was designed to do: anyone can use bwrap, but
nothing inside bwrap gets capabilities. Claude Code's sandbox needs a capability inside bwrap. The two
can't both be true for the same `/usr/bin/bwrap`.

Two details that rule out the obvious fixes:

- **There is no helper path to write a profile for** (F8). AppArmor attaches a profile to a program by
  its path. The helper runs from a memory file, and Claude Code's own file moves with every update (F7).
- **A profile for the helper wouldn't take effect anyway** [inferred]. The rule that starts it,
  `pix /** -> &bwrap//&unpriv_bwrap`, names its target. A named target overrides any profile attached by
  path, and a stack can only take permissions away. Adding a third profile can never give back a
  capability that `unpriv_bwrap` denies.

## 2. The options

The question for each option is the same: who gets back the ability Ubuntu took away (a user namespace
with capabilities in it), and to which programs.

### A. A profile for Claude Code's `apply-seccomp` helper: not possible

The idea was to attach a profile that allows `userns` and capabilities to the helper's path, possibly with
a glob to cover updates. There is no path to attach it to (F8). Even if there were, it would sit under
`/home/demo/.local/share/claude/versions/*` (F7), a folder the account itself can write. Any program the
account runs could put a binary there and get the exception. That is a bypass for the whole account, not a
narrow exception. And the named stack target stops it from taking effect anyway (see above). **Rejected.**

### B. A `local/bwrap-userns-restrict` or `local/unpriv_bwrap` override: works machine-wide, too wide

Both include files exist so a site can change Ubuntu's rules (F3, F4). To make this work, the override has
to give capabilities back to bwrap's children, either by changing the stack target in
`local/bwrap-userns-restrict` or by allowing `capability sys_admin` in `local/unpriv_bwrap`. An allow
can't beat `audit deny capability` in the same profile. That would need AppArmor's newer rule
priority [inferred: AppArmor 4.1+; untested on 5.0].

- **Security in plain words:** every user on the computer, and every program, can run `/usr/bin/bwrap`.
  After this change, anything started by bwrap gets a user namespace with capabilities again: Flatpak apps,
  desktop thumbnailers, or a malicious program that just calls bwrap. For anyone who can run bwrap, which
  is everyone, it is almost the same as turning the sysctl off.
- It also edits rules Ubuntu owns, which future AppArmor updates may change under it.

**Rejected** as the default. Anthropic's documented fix (F10) is a variant of this: a profile named `bwrap`
for `/usr/bin/bwrap` has the same name and path as Ubuntu's. Loading it replaces Ubuntu's profile for the
whole machine. Which one is in force after a reboot depends on the order the files load in, and an
`apparmor` package update puts Ubuntu's back [inferred].

### C. seeyourai's own copy of bwrap, at a root-owned path, with its own profile: recommended

The worker installs a byte-for-byte copy of `/usr/bin/bwrap` at
`/usr/local/libexec/seeyourai/bwrap`. It is owned by root, and only root and the worker account's group can
run it: by its full path, any process of the worker account (an agent's Bash, an npm postinstall, any
session of that account) and of its primary group, not only jobs. A small profile attached to that path allows `userns`, in the same style as the profiles Ubuntu
itself ships for Chrome and other apps that need user namespaces. The worker puts that folder first on
PATH **only for the Claude Code it starts for a job** (F13, F15). That only decides which bwrap Claude
Code picks by default; it does not stop other programs of the account from running the copy by its full
path. Everything that doesn't use the copy keeps using `/usr/bin/bwrap` under Ubuntu's rules, including
the worker's own git packing (F14).

- **Security in plain words:**
  - **Who gets the exception.** Programs started through seeyourai's copy. Any process of the worker
    account (and its primary group) can run the copy by its full path: an agent's Bash, an npm
    postinstall, any session of that account, not only jobs. In plain words: this lets programs run by
    the worker account create user namespaces (as on Ubuntu before 23.10 and most other Linux systems);
    other accounts keep Ubuntu's restriction. Running the worker as its own account narrows this
    further.
  - **What's inside it.** Everything those programs start inherits the profile, the job's own commands
    included. So code a job runs can create user namespaces with capabilities inside them. That exposes
    more of the kernel to it, which is the risk Ubuntu's restriction exists to reduce.
  - **How that compares.** It is the normal state of Debian, Fedora, Arch and Ubuntu before 23.10, and of
    Ubuntu's own app profiles. The job is still inside Claude Code's full sandbox: read-only disk except
    the job's folder, the deny-read list, no network beyond the allowed hosts, and the seccomp filter on
    Unix sockets.
  - **The narrower version doesn't hold.** We could try to give capabilities only to the helper, by
    matching its memory file. But a job can make a memory file with any name it likes, so matching it would
    give only the look of a narrower rule. Not worth it.
  - **A known Ubuntu-wide gap.** An unconfined program can ask to run under any loaded profile
    (`aa-exec -p`). That is a known way around the restriction for every profile Ubuntu ships, and Ubuntu
    closes it with `kernel.apparmor_restrict_unprivileged_unconfined`. Our profile adds nothing new there
    [inferred]. The test plan records that sysctl's value.
- **Cost.** The copy has to stay the same as the system's bwrap when Ubuntu updates bubblewrap. An apt
  hook re-copies it after every package change. The worker also compares the two before each Claude Code
  job and never runs a stale copy (see [section 4](#4-how-seeyourai-installs-it)).
- **Survives Claude Code updates.** Nothing depends on Claude Code's path or version. Only bwrap's path
  matters.
- **Needs one root step**, once per computer (and again only if it is removed).

### D. `sysctl kernel.apparmor_restrict_unprivileged_userns=0`: the fallback the owner doesn't want

One line in `/etc/sysctl.d/`, and every program of every user can create user namespaces with
capabilities again: browsers' content processes, any downloaded program, any other account. It is the
simplest fix and the widest one, and it undoes Ubuntu's protection for the whole machine to fix one
program. **Not recommended.** Documented only as the owner's own last resort, never done by seeyourai.

### E. Claude Code settings that skip the nested namespace: rejected

F11 (81799) reports that with `sandbox.network.allowAllUnixSockets: true` the nested namespace isn't
needed [reported]. Those settings exist to keep the job's commands from opening Unix sockets. On a Linux
worker, sockets such as the user's systemd and D-Bus sockets under `/run/user/<uid>/`, tmux's socket or a
docker socket can run things **outside** the sandbox (`systemd-run --user`, `tmux send-keys`). This repo
already refuses Linux setup steps for exactly this reason (`src/lib/jobs/job-sandbox.ts`). Turning the
filter off trades a kernel-surface risk for a direct way out of the sandbox. **Rejected.** For the same
reason, any "weaker nested sandbox" mode is not an option for jobs.

### F. Wait for an upstream fix: track, don't wait

Installing a seccomp filter needs only `no_new_privs`, not a user namespace, so Claude Code could one day
stop needing the nested namespace [inferred]. The design below checks whether the stock bwrap works
before it suggests anything, so if an upstream or Ubuntu change fixes it, seeyourai stops asking for the
install by itself, and the owner can uninstall.

### Summary

| Option | Works | Who gets user namespaces with capabilities | Survives Claude Code updates | Survives bubblewrap updates | Root step |
|---|---|---|---|---|---|
| A. helper-path profile | no (no path) | — | — | — | — |
| B. local override | yes [inferred] | everyone who can run bwrap | yes | depends on Ubuntu's file | once |
| C. seeyourai bwrap copy | yes [inferred, T1–T3] | the worker account's Claude Code jobs only | yes | yes (apt hook + check) | once |
| D. sysctl 0 | yes | every program of every user | yes | yes | once |
| E. allowAllUnixSockets | yes [reported] | nobody, but the sandbox gets a way out | — | — | none |

## 3. Recommendation

**Option C.** It is the narrowest fix that can work: one root-owned path that only the worker account (and
its primary group) can run, and that Claude Code uses by default only for jobs. It works the same way on any Linux worker. The
install is one root step, it is idempotent, and it can be removed. It doesn't touch Ubuntu's own profiles
or the machine-wide sysctl.

The decision is the owner's, because it changes a security setting on the worker. The proposed wording
for the ask: "Ubuntu blocks a part of Claude Code's sandbox on demo-linux. Install seeyourai's exception
(one command, asks for your password)? This lets programs run by the demo account create user namespaces
(as on Ubuntu before 23.10 and most other Linux systems); other accounts keep Ubuntu's restriction.
Running the worker as its own account narrows this further."

## 4. How seeyourai installs it

### Detect (no root, at `worker join`, at worker start, and in `seeyourai doctor`)

It is needed when all of these hold:

1. The platform is Linux, and `/proc/sys/kernel/apparmor_restrict_unprivileged_userns` reads `1`. A missing
   file means the kernel has no such restriction: not needed.
2. AppArmor is on (`/sys/module/apparmor/parameters/enabled` is `Y`) and `apparmor_parser` exists.
   Otherwise it can't be installed here (for example in a container): say so and stop.
3. **The stock bwrap fails the probe and the copy would pass it.** The probe is a check by behaviour, not by
   version or by the name of Ubuntu's file:

   ```sh
   bwrap --unshare-user --unshare-pid --die-with-parent --ro-bind / / --dev /dev --proc /proc \
     -- /usr/bin/unshare --user --map-root-user true
   ```

   It does what Claude Code's helper does: a second user namespace inside bwrap, plus the setgroups write
   that `--map-root-user` needs [inferred: T0 confirms it fails on stock exactly as F6 does]. If the stock
   bwrap passes the probe, nothing is installed.

The answer is one line in the worker's info (shown on its card on the Computers page) and a
`seeyourai doctor` check on Linux, "Job sandbox". When it is needed, it carries the fix command, like the
existing linger check in `src/commands/machine-check.ts`.

### Install: `seeyourai worker sandbox install`

seeyourai itself never runs `sudo` unasked (docs/LINUX.md). This command runs as the worker account. It
prints the root script below in full, then runs it with `sudo sh` (which asks for the password), so the
owner sees exactly what runs as root. `install.sh --worker` offers it after joining when detection says
it is needed, and only with a terminal to answer y/N. Without a terminal it prints the command. The
worker account's name is filled in when the script is generated; here it is `demo`.

```sh
#!/bin/sh
# seeyourai: let a seeyourai worker's job sandbox (Claude Code's Bash sandbox) run under Ubuntu's
# user-namespace restriction. Run as root. Safe to run again. Undo: seeyourai worker sandbox uninstall
set -eu
WORKER_USER=demo
GROUP=$(id -gn "$WORKER_USER")
DIR=/usr/local/libexec/seeyourai
PROFILE=/etc/apparmor.d/seeyourai-bwrap
HOOK=/etc/apt/apt.conf.d/80seeyourai-bwrap

[ -x /usr/bin/bwrap ] || { echo "install bubblewrap first: apt install bubblewrap socat" >&2; exit 1; }
command -v apparmor_parser >/dev/null 2>&1 || { echo "AppArmor's apparmor_parser is not installed" >&2; exit 1; }

install -d -m 0755 -o root -g root "$DIR"

# Every temporary file lives in a folder made by mktemp and removed on any exit, so a crash never leaves a
# half-written file where AppArmor (in its folder) or apt (in its folder) would read it.
TMPS=""
cleanup() { for t in $TMPS; do rm -f "$t"/*; rmdir "$t" 2>/dev/null || true; done; }
trap cleanup EXIT
mktmp() { T=$(mktemp -d "$1/.seeyourai-tmp.XXXXXX"); TMPS="$TMPS $T"; }

# Keeps the copy identical to the system's bwrap. Run now, and by apt after every package change.
mktmp "$DIR"
cat > "$T/refresh-bwrap" <<EOF
#!/bin/sh
set -eu
[ -x /usr/bin/bwrap ] || exit 0
T=\$(mktemp -d "$DIR/.seeyourai-tmp.XXXXXX")
trap 'rm -f "\$T/bwrap"; rmdir "\$T"' EXIT
if ! cmp -s /usr/bin/bwrap $DIR/bwrap 2>/dev/null; then
  install -m 0750 -o root -g $GROUP /usr/bin/bwrap "\$T/bwrap"
  mv -f "\$T/bwrap" $DIR/bwrap
fi
# Even when the bytes match: a wrong owner, group or mode is put right too.
chown root:$GROUP $DIR/bwrap
chmod 0750 $DIR/bwrap
EOF
chown root:root "$T/refresh-bwrap"; chmod 0755 "$T/refresh-bwrap"
mv -f "$T/refresh-bwrap" "$DIR/refresh-bwrap"
"$DIR/refresh-bwrap"

mktmp "$(dirname "$PROFILE")"
cat > "$T/profile" <<'EOF'
# seeyourai: seeyourai's own copy of bwrap may create user namespaces (Claude Code's Bash sandbox
# needs a nested one). Any program run by the worker account (and its primary group) can run this copy
# by its full path, not only jobs; other accounts cannot. /usr/bin/bwrap keeps Ubuntu's
# bwrap-userns-restrict profile. Installed by `seeyourai worker sandbox install`.
abi <abi/4.0>,
include <tunables/global>

profile seeyourai-bwrap /usr/local/libexec/seeyourai/bwrap flags=(unconfined) {
  userns,

  include if exists <local/seeyourai-bwrap>
}
EOF
chown root:root "$T/profile"; chmod 0644 "$T/profile"
if cmp -s "$T/profile" "$PROFILE" 2>/dev/null; then :; else mv -f "$T/profile" "$PROFILE"; fi
apparmor_parser -r -W "$PROFILE"

mktmp "$(dirname "$HOOK")"
cat > "$T/hook" <<EOF
// seeyourai: keep seeyourai's copy of bwrap the same as /usr/bin/bwrap after package changes. Never fails apt.
DPkg::Post-Invoke { "if [ -x $DIR/refresh-bwrap ]; then $DIR/refresh-bwrap || true; fi"; };
EOF
chown root:root "$T/hook"; chmod 0644 "$T/hook"
mv -f "$T/hook" "$HOOK"

echo "seeyourai: job sandbox exception installed for $WORKER_USER (profile seeyourai-bwrap)"
```

Notes on the script:

- **It is idempotent.** Each file is written in a folder made by `mktemp` (removed by a trap, so a crash leaves nothing for AppArmor or apt to read) and then renamed into place. The copy is
  replaced only when it differs. `apparmor_parser -r` replaces or loads the profile, and `-W` writes its
  cache, so it loads at boot with the other profiles in `/etc/apparmor.d/`.
- **`flags=(unconfined)` with `userns,`** is the form Ubuntu uses for its own app profiles. Nothing else is
  confined or allowed beyond today's behaviour. The only effect is that user namespaces created under it
  keep their capabilities. It relies on programs bwrap starts inheriting the profile, since they have no
  profile of their own [inferred: T2 checks it]. If they don't inherit it, the fallback is an enforcing
  profile with `allow all,` and `allow ix /**,` (AppArmor 4+ syntax), still at this one path.
- **Run permission (`0750 root:<group>`)** keeps other accounts out. If the account's primary group is
  shared (for example `users`), the others in that group can run the copy too. In that case the command
  says so, and the owner can create a group just for it.
- The profile's name and path are seeyourai's own, so they never collide with Ubuntu's `bwrap`
  profile (the problem with F10).

### Use it (in the worker, for each Claude Code job)

Before starting Claude Code for a job on Linux, the worker picks the bwrap:

1. If detection says not needed, nothing changes.
2. If it is needed, the copy is used only when it exists, is owned by root, can't be written by group or
   others, is identical to `/usr/bin/bwrap`, and passes the probe. Then
   `/usr/local/libexec/seeyourai` goes first on the job's PATH (F13). Nothing else is in that folder that
   Claude Code would find. `refresh-bwrap` is there too, but only root can usefully run it.
3. Otherwise the job is refused at the start, before any model call, with the reason and the fix, next
   to the existing bwrap/socat check (`missingSandboxTool` in `src/lib/jobs/init-guard.ts`):
   - not installed: "Claude Code's sandbox can't start here: Ubuntu's AppArmor blocks its nested user
     namespace. Run once on this computer: `seeyourai worker sandbox install` (asks for your password)."
   - out of date: "seeyourai's copy of bwrap differs from /usr/bin/bwrap (bubblewrap was updated without
     apt). Run: `seeyourai worker sandbox install`."

It never falls back to running unsandboxed (F12 stays as it is).

### Remove: `seeyourai worker sandbox uninstall`

The same pattern: it prints the script, then runs it with `sudo sh`.

```sh
#!/bin/sh
set -eu
# Unload the profile first (it needs the file), then drop its compiled cache entry so it can't come back at boot.
apparmor_parser -R /etc/apparmor.d/seeyourai-bwrap 2>/dev/null || true
rm -f /etc/apparmor.d/seeyourai-bwrap /etc/apt/apt.conf.d/80seeyourai-bwrap
for c in /var/cache/apparmor/*/seeyourai-bwrap /var/cache/apparmor/seeyourai-bwrap /etc/apparmor.d/cache.d/seeyourai-bwrap; do
  [ -f "$c" ] && rm -f "$c"
done
true
rm -f /usr/local/libexec/seeyourai/bwrap /usr/local/libexec/seeyourai/refresh-bwrap
rmdir /usr/local/libexec/seeyourai 2>/dev/null || true
echo "seeyourai: job sandbox exception removed"
```

`seeyourai worker leave` and `seeyourai uninstall` print this command when the profile is installed. They
don't run it themselves, because it needs root.

## 5. The self-check runs a real sandboxed command (SYA-766)

The self-check job (`src/lib/jobs/worker-self-check.ts`, run through `runJob` by `realSelfCheckRun` in
`src/commands/worker-agent.ts`) asks only for "PONG", so it passes on a worker where no command can run.
The change:

- **Prompt:** "Run this exact command with the Bash tool, then reply with exactly what it printed:
  `echo sya-<random>`". The token is new for each check, so the model can't pass without running the
  command.
- **Pass** only when the job's events show a Bash tool call whose result is not an error, and both that
  result and the final reply contain the token. The worker already reads the job's stream-json events.
  `SelfCheckRun` returns the Bash result alongside `result`.
- **Fail** with the first line of the Bash error, in the existing short-reason style. A known sandbox
  error is named with its fix: `setgroups`, `capability-restricted`, `Operation not permitted` from
  bwrap, or `No permissions to create new namespace` become "Claude Code's Bash sandbox could not start
  (Ubuntu's AppArmor user-namespace restriction): run `seeyourai worker sandbox install`". Other errors are
  shown as they are.
- A failure pauses the worker as today. `worker start` checks again, so after the install the owner
  runs `seeyourai worker start` and the worker takes jobs again.
- The start-time guard in section 4 makes the common case fail in under a second with no model call. The
  self-check is still what proves the whole path works on the release in use.

## 6. Test plan on a real Ubuntu 26.04 worker

On `demo-linux`, as `demo` unless it says root. Record the output of each step on the card.

**T0. Baseline.** Record `uname -r`, `apparmor_parser --version`, `dpkg -l bubblewrap apparmor`,
`claude --version`, and the values of `kernel.apparmor_restrict_unprivileged_userns` and
`kernel.apparmor_restrict_unprivileged_unconfined`. Run the probe with `/usr/bin/bwrap`: it must fail, with
an `unpriv_bwrap` `capable` denial in `journalctl -k`, like F6. Run a test job with one Bash command: it
fails as before.

**T1 (decides the design). Does Claude Code use the bwrap on its PATH?** Install as root. Run a job with
`/usr/local/libexec/seeyourai` first on PATH. While it runs, `ps -eo pid,args | grep bwrap` and
`cat /proc/<bwrap pid>/attr/current` must show `/usr/local/libexec/seeyourai/bwrap` under
`seeyourai-bwrap`. If Claude Code runs `/usr/bin/bwrap` by full path instead, option C can't work as
designed. Stop there and come back to this page (and report upstream).

**T2. Inheritance.** In the same job, have Bash print `cat /proc/self/attr/current`. Expect
`seeyourai-bwrap (unconfined)`, not an `unpriv_bwrap` stack. `journalctl -k` must show no new
`unpriv_bwrap` denials. If the label is wrong, try the enforcing fallback profile from section 4.

**T3. A real job passes.** A job running `uname -a`, `git status` in a repo checkout, and a write in its
own folder. All succeed. The worker self-check (with SYA-766) passes.

**T4. The sandbox still holds.** From a job, each of these must be refused, as on a macOS worker:
- reading a denied place (a file in `/home/demo` outside the job's folder);
- writing outside the job's folder;
- reaching a host that isn't allowed;
- connecting to `/run/user/<uid>/bus` and to tmux's socket (the seccomp filter is working).

**T5. The restriction stays for everyone else.**
- As `demo`, outside seeyourai, the probe with `/usr/bin/bwrap` still fails.
- As a second test account, the probe with `/usr/bin/bwrap` fails, and running
  `/usr/local/libexec/seeyourai/bwrap` gives "Permission denied".
- As that second account, try `aa-exec -p seeyourai-bwrap -- unshare -Ur true` and record the result
  next to the `..._unconfined` value from T0.

**T6. Idempotent.** Run the install twice more. Both exit 0, the files' times and hashes don't change,
and `aa-status` lists `seeyourai-bwrap` once.

**T7. bubblewrap update.** As root, `apt reinstall bubblewrap`. The hook ran: `cmp` of the copy and
`/usr/bin/bwrap` is equal. A job still passes. Then make the copy differ by hand (as root, copy another
binary over it). The next job is refused with the "out of date" message, and `seeyourai worker sandbox
install` fixes it.

**T8. Claude Code update.** Update Claude Code. A new folder appears under
`/home/demo/.local/share/claude/versions/`. A job passes without running the install again.

**T9. Reboot.** After a reboot, `sudo aa-status | grep seeyourai-bwrap` lists the profile, and a job
passes.

**T10. AppArmor 5.0.2 update.** As root, `apt upgrade` (apparmor 5.0.0~beta1 to 5.0.2), then
`apparmor_parser -QT /etc/apparmor.d/seeyourai-bwrap` (it must compile with `abi <abi/4.0>`). Diff
`/etc/apparmor.d/bwrap-userns-restrict` before and after. Reboot, then repeat T0's stock probe, T2, T3,
T4 and T5.
- If the stock probe now **passes** (Ubuntu or AppArmor changed), detection must report "not needed",
  and the owner can uninstall.
- If it still fails, the exception must keep working.

**T11. Uninstall.** Run `seeyourai worker sandbox uninstall`. `aa-status` no longer lists the profile,
the files are gone, and the next job is refused with the "not installed" message. The self-check fails
and names the sandbox error. Install again, then `seeyourai worker start`: the worker takes jobs again.

**T12. Other Linux.** On any non-Ubuntu Linux worker available (Debian, Fedora), detection says "not
needed" and the existing path is unchanged.

## Out of scope, seen in the same test

- **`.bashrc: Permission denied`** in the job's Bash output. Likely Claude Code's shell reading
  `/home/demo/.bashrc`, which the job's deny list closes (the worker denies the home, F12) [inferred]. It
  is probably noise, and is not caused by AppArmor. It belongs on its own card if it turns out to matter.
- **Linux setup steps.** A repo job's setup step is refused on Linux by design until the Linux sandbox
  closes the Unix sockets a setup command could use (`src/lib/jobs/job-sandbox.ts`). This design doesn't
  change that.
- **Unrelated kernel-log denials** from other Ubuntu programs under the `unprivileged_userns` profile.
