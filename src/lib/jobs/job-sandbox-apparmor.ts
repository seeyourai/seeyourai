// Claude Code's Bash sandbox on Ubuntu with AppArmor's user-namespace restriction (docs/WORKERS.md#linux-ubuntus-user-namespace-restriction,
// option C). Ubuntu lets /usr/bin/bwrap create a user namespace but strips every capability from what bwrap starts, and Claude Code's
// sandbox needs a nested one. seeyourai keeps its own root-owned copy of bwrap, with an AppArmor profile of its own, and puts it
// first on PATH for the Claude Code a job starts. PATH only decides what Claude Code picks by default: any program run by the worker
// account (or its primary group) can run the copy by its full path.
//
// This file only detects, decides and writes the root scripts. It never runs `sudo` by itself (the CLI does, at a terminal).

import { existsSync, lstatSync, readFileSync } from 'node:fs'

export const SANDBOX_DIR = '/usr/local/libexec/seeyourai'
export const SANDBOX_BWRAP = `${SANDBOX_DIR}/bwrap`
export const SANDBOX_REFRESH = `${SANDBOX_DIR}/refresh-bwrap`
export const SANDBOX_PROFILE = '/etc/apparmor.d/seeyourai-bwrap'
export const SANDBOX_APT_HOOK = '/etc/apt/apt.conf.d/80seeyourai-bwrap'
/** Where AppArmor keeps the compiled profile (`apparmor_parser -W`): a folder per kernel feature set, or a flat one. */
export const SANDBOX_CACHE_DIRS = ['/var/cache/apparmor', '/etc/apparmor.d/cache.d'] as const
export const SYSTEM_BWRAP = '/usr/bin/bwrap'
export const INSTALL_COMMAND = 'seeyourai worker sandbox install'
export const UNINSTALL_COMMAND = 'seeyourai worker sandbox uninstall'

/** The plain truth about who gets the exception. Used by install's output, doctor and the docs say the same. */
export const SANDBOX_SCOPE_TEXT = (account: string): string =>
  `This lets programs run by the ${account} account create user namespaces (as on Ubuntu before 23.10 and most other Linux systems); other accounts keep Ubuntu's restriction. Running the worker as its own account narrows this further.`

/** Every path the install and uninstall scripts may touch (a test holds the scripts to it). */
export const SANDBOX_PATHS: readonly string[] = [SANDBOX_DIR, SANDBOX_BWRAP, SANDBOX_REFRESH, SANDBOX_PROFILE, SANDBOX_APT_HOOK, SYSTEM_BWRAP, ...SANDBOX_CACHE_DIRS]

/**
 * - not-needed: not Linux, no restriction, or the stock bwrap already works.
 * - unsupported: restricted, but AppArmor cannot load a profile here (a container); nothing can be installed.
 * - missing / stale / unsafe / broken: restricted, and seeyourai's copy is not there / differs from the system's /
 *   is not a plain root-owned file in a root-owned folder, or is writable by others / fails the probe.
 * - ok: restricted, and the copy is good to use.
 */
export type SandboxState = 'not-needed' | 'unsupported' | 'missing' | 'stale' | 'unsafe' | 'broken' | 'ok'

export interface SandboxDeps {
  platform?: NodeJS.Platform
  /** Text of a file, or null when it cannot be read. */
  read?: (path: string) => string | null
  exists?: (path: string) => boolean
  /** Owner and mode (with the file type bits) of a path, not following links, or null when it is not there. */
  stat?: (path: string) => { uid: number; mode: number } | null
  /** Are the two files byte for byte the same? */
  same?: (a: string, b: string) => boolean
  /** Does a user namespace nested in the given bwrap's sandbox work (the probe of the design, section 4)? */
  probe?: (bwrap: string) => Promise<boolean>
  /** Is apparmor_parser installed (it lives in /usr/sbin, which a user's PATH may lack)? */
  hasParser?: () => boolean
}

/** The probe starts unshare by its absolute path, not whatever PATH finds first. */
export const UNSHARE = '/usr/bin/unshare'

const real: Required<Omit<SandboxDeps, 'platform'>> = {
  read: p => { try { return readFileSync(p, 'utf8') } catch { return null } },
  exists: p => existsSync(p),
  stat: p => { try { const s = lstatSync(p); return { uid: s.uid, mode: s.mode } } catch { return null } },
  same: (a, b) => { try { return Buffer.compare(readFileSync(a), readFileSync(b)) === 0 } catch { return false } },
  probe: probeBwrap,
  hasParser: () => ['/usr/sbin/apparmor_parser', '/sbin/apparmor_parser', '/usr/bin/apparmor_parser'].some(p => existsSync(p)) || Bun.which('apparmor_parser') !== null,
}

const S_IFMT = 0o170000
const isRegular = (mode: number): boolean => (mode & S_IFMT) === 0o100000
const isDirectory = (mode: number): boolean => (mode & S_IFMT) === 0o040000

/** The probe's argv: what Claude Code's helper does, a second user namespace inside bwrap with the setgroups write `--map-root-user` needs. */
export function probeArgv(bwrap: string): string[] {
  return [bwrap, '--unshare-user', '--unshare-pid', '--die-with-parent', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--', UNSHARE, '--user', '--map-root-user', 'true']
}

/**
 * Remembers the stock bwrap's probe result for as long as the key stays the same, so a worker doesn't run it twice per job (each run
 * makes AppArmor log a DENIED line). A null key means "can't tell": always probe. Only the one in-flight result per key is kept.
 */
export function cachedProbe(key: () => string | null, run: (bwrap: string) => Promise<boolean>): (bwrap: string) => Promise<boolean> {
  let last: { key: string; result: boolean } | null = null
  return async bwrap => {
    const k = key()
    if (k !== null && last?.key === k) return last.result
    const result = await run(bwrap)
    last = k === null ? null : { key: k, result }
    return result
  }
}

/** This boot + the system bwrap's modification time + the sysctl: any change of these probes again. */
function stockProbeKey(): string | null {
  try {
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    const sysctl = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim()
    return `${boot}|${lstatSync(SYSTEM_BWRAP).mtimeMs}|${sysctl}`
  } catch { return null }
}
const stockProbe = cachedProbe(stockProbeKey, probeBwrapNow)
async function probeBwrap(bwrap: string): Promise<boolean> {
  return bwrap === SYSTEM_BWRAP ? stockProbe(bwrap) : probeBwrapNow(bwrap)
}

async function probeBwrapNow(bwrap: string): Promise<boolean> {
  try {
    const p = Bun.spawn(probeArgv(bwrap), { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const timer = setTimeout(() => p.kill(), 10_000)
    const code = await p.exited
    clearTimeout(timer)
    return code === 0
  } catch { return false }
}

/** Detection, without root. Never installs anything. */
export async function detectJobSandbox(o: SandboxDeps = {}): Promise<{ state: SandboxState }> {
  const platform = o.platform ?? process.platform
  const d: Required<SandboxDeps> = { ...real, platform, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) }
  if (platform !== 'linux') return { state: 'not-needed' }
  // A missing file means the kernel has no such restriction.
  if (d.read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns')?.trim() !== '1') return { state: 'not-needed' }
  if (!d.exists(SYSTEM_BWRAP)) return { state: 'not-needed' } // no bwrap at all: the missing-tool message says so
  // The stock bwrap works (Ubuntu or AppArmor changed): nothing to install, and a copy already there is not used.
  if (await d.probe(SYSTEM_BWRAP)) return { state: 'not-needed' }
  if (d.read('/sys/module/apparmor/parameters/enabled')?.trim() !== 'Y' || !d.hasParser()) return { state: 'unsupported' }
  const st = d.stat(SANDBOX_BWRAP)
  if (!st) return { state: 'missing' }
  // A real file (not a link), root-owned, not writable by group or others, no setuid or setgid bit.
  if (!isRegular(st.mode) || st.uid !== 0 || (st.mode & 0o022) !== 0 || (st.mode & 0o6000) !== 0) return { state: 'unsafe' }
  // And the folder it is in: a real folder, root-owned, not writable by group or others (else the file could be swapped).
  const dir = d.stat(SANDBOX_DIR)
  if (!dir || !isDirectory(dir.mode) || dir.uid !== 0 || (dir.mode & 0o022) !== 0) return { state: 'unsafe' }
  if (!d.same(SYSTEM_BWRAP, SANDBOX_BWRAP)) return { state: 'stale' }
  return (await d.probe(SANDBOX_BWRAP)) ? { state: 'ok' } : { state: 'broken' }
}

/** What the owner is told, in one line, for each state that needs saying. Null when nothing needs saying. */
export function sandboxStateLine(state: SandboxState): { level: 'ok' | 'warn' | 'fail'; text: string; fix?: string } | null {
  switch (state) {
    case 'not-needed': return null
    case 'ok': return { level: 'ok', text: "Claude Code's Bash sandbox runs through seeyourai's own copy of bwrap (Ubuntu's AppArmor user-namespace restriction is on)." }
    case 'unsupported': return { level: 'warn', text: "Ubuntu's AppArmor blocks Claude Code's nested user namespace here, and AppArmor can't load a profile on this computer (a container?), so Claude Code jobs can't run." }
    case 'missing': return { level: 'fail', text: "Ubuntu's AppArmor blocks Claude Code's nested user namespace: Claude Code jobs can't run Bash here.", fix: INSTALL_COMMAND }
    case 'stale': return { level: 'fail', text: "seeyourai's copy of bwrap differs from /usr/bin/bwrap (bubblewrap was updated without apt).", fix: INSTALL_COMMAND }
    case 'unsafe': return { level: 'fail', text: `seeyourai's copy of bwrap (${SANDBOX_BWRAP}) is not a plain file owned by root (or its folder is not), or others can write to it, or it has a setuid bit, so it is not used.`, fix: INSTALL_COMMAND }
    case 'broken': return { level: 'fail', text: "seeyourai's copy of bwrap is there, but the sandbox probe still fails with it.", fix: INSTALL_COMMAND }
  }
}

/** What a job does about it: a PATH folder to put first, nothing, or a refusal. Never an unsandboxed run. */
export type JobSandboxChoice = { ok: true; pathFirst?: string } | { ok: false; state: Exclude<SandboxState, 'not-needed' | 'ok'> }

export async function chooseJobSandbox(o: SandboxDeps = {}): Promise<JobSandboxChoice> {
  const { state } = await detectJobSandbox(o)
  if (state === 'not-needed') return { ok: true }
  if (state === 'ok') return { ok: true, pathFirst: SANDBOX_DIR }
  return { ok: false, state }
}

/** The job's PATH with the folder of seeyourai's bwrap copy first (only for the Claude Code a job starts). */
export function pathWithSandbox(path: string | undefined, folder: string): string {
  return [folder, ...(path ?? '').split(':').filter(p => p && p !== folder)].join(':')
}

const ACCOUNT_RE = /^[a-z_][a-z0-9_.-]{0,31}\$?$/i

/** The root script that installs the exception (design, section 4). `user` is the worker account. */
export function installScript(user: string): string {
  if (!ACCOUNT_RE.test(user)) throw new Error(`not a safe account name: ${JSON.stringify(user)}`)
  return `#!/bin/sh
# seeyourai: let a seeyourai worker's job sandbox (Claude Code's Bash sandbox) run under Ubuntu's
# user-namespace restriction. Run as root. Safe to run again. Undo: ${UNINSTALL_COMMAND}
set -eu
WORKER_USER=${user}
GROUP=$(id -gn "$WORKER_USER")
DIR=${SANDBOX_DIR}
PROFILE=${SANDBOX_PROFILE}
HOOK=${SANDBOX_APT_HOOK}

[ -x ${SYSTEM_BWRAP} ] || { echo "install bubblewrap first: apt install bubblewrap socat" >&2; exit 1; }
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
[ -x ${SYSTEM_BWRAP} ] || exit 0
T=\\$(mktemp -d "$DIR/.seeyourai-tmp.XXXXXX")
trap 'rm -f "\\$T/bwrap"; rmdir "\\$T"' EXIT
if ! cmp -s ${SYSTEM_BWRAP} $DIR/bwrap 2>/dev/null; then
  install -m 0750 -o root -g $GROUP ${SYSTEM_BWRAP} "\\$T/bwrap"
  mv -f "\\$T/bwrap" $DIR/bwrap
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
# by its full path, not only jobs; other accounts cannot. ${SYSTEM_BWRAP} keeps Ubuntu's
# bwrap-userns-restrict profile. Installed by \`${INSTALL_COMMAND}\`.
abi <abi/4.0>,
include <tunables/global>

profile seeyourai-bwrap ${SANDBOX_BWRAP} flags=(unconfined) {
  userns,

  include if exists <local/seeyourai-bwrap>
}
EOF
chown root:root "$T/profile"; chmod 0644 "$T/profile"
if cmp -s "$T/profile" "$PROFILE" 2>/dev/null; then :; else mv -f "$T/profile" "$PROFILE"; fi
apparmor_parser -r -W "$PROFILE"

mktmp "$(dirname "$HOOK")"
cat > "$T/hook" <<EOF
// seeyourai: keep seeyourai's copy of bwrap the same as ${SYSTEM_BWRAP} after package changes. Never fails apt.
DPkg::Post-Invoke { "if [ -x $DIR/refresh-bwrap ]; then $DIR/refresh-bwrap || true; fi"; };
EOF
chown root:root "$T/hook"; chmod 0644 "$T/hook"
mv -f "$T/hook" "$HOOK"

echo "seeyourai: job sandbox exception installed for $WORKER_USER (profile seeyourai-bwrap)"
`
}

/** The root script that removes it. */
export function uninstallScript(): string {
  return `#!/bin/sh
set -eu
# Unload the profile first (it needs the file), then drop its compiled cache entry so it can't come back at boot.
apparmor_parser -R ${SANDBOX_PROFILE} 2>/dev/null || true
rm -f ${SANDBOX_PROFILE} ${SANDBOX_APT_HOOK}
for c in ${SANDBOX_CACHE_DIRS[0]}/*/seeyourai-bwrap ${SANDBOX_CACHE_DIRS[0]}/seeyourai-bwrap ${SANDBOX_CACHE_DIRS[1]}/seeyourai-bwrap; do
  [ -f "$c" ] && rm -f "$c"
done
true
rm -f ${SANDBOX_BWRAP} ${SANDBOX_REFRESH}
rmdir ${SANDBOX_DIR} 2>/dev/null || true
echo "seeyourai: job sandbox exception removed"
`
}
