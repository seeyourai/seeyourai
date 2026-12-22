#!/usr/bin/env bash
# Install seeyourai: a release's binary, or the CLI from this checkout.
#
#   curl -fsSL https://github.com/seeyourai/seeyourai/releases/latest/download/install.sh | bash
#                                piped, or run from anywhere but a checkout: download
#                                the latest release's binary, check it against the
#                                release's SHA256SUMS and install it, with the
#                                dashboard service and the every-minute tick, and
#                                fetch that release's Android app for the dashboard
#                                to offer (when it carries one). No checkout and no bun.
#
#   ./install.sh                 in a checkout: dev-link install. Put an opaque
#                                `seeyourai` launcher on your PATH that runs the
#                                TypeScript CLI from source, so edits to src/*.ts
#                                take effect immediately. Needs bun. No service and
#                                no tick unless asked for.
#
#   ./install.sh --compiled      in a checkout: build a standalone binary
#                                (`bun build --compile`) and install THAT — the
#                                artifact end users run (no bun needed to run it;
#                                bun is still needed here to build).
#
# With a terminal, missing tmux, Claude Code or git are offered: it lists the commands it would
# run (each the tool's own, never with sudo) and runs them on one yes. With no terminal, or no,
# it only says how to get them.
#
# With a terminal (even when piped from curl) and the dashboard service, a Locked computer (as a
# new install is) with no way to sign in yet is asked for the dashboard's PIN there, and the page
# is opened. Ctrl-C at the tools question or while they install skips the rest of them only.
#
# Flags:
#   --bindir DIR     where to put the `seeyourai` launcher (default
#                    $SEEYOURAI_BINDIR, else $SEEYOURAI_HOME/bin, else
#                    ~/.seeyourai/bin)
#   --binary         a release's binary (macOS on Apple silicon, Linux x86-64);
#                    the default when not run from a checkout
#   --compiled       compiled-binary install instead of dev-link
#   --version vX     with --binary: that release instead of the latest
#                    (v2026.12.1 or 2026.12.1; a beta only when named)
#   --worker         with --binary: after installing, join a primary computer as a worker:
#                    runs `seeyourai worker join`, which asks (on your terminal, even when
#                    piped from curl) for the primary computer and the short code its
#                    Add worker dialog shows. With no terminal it prints the exact command
#                    to run instead.
#   --no-daemon      with --binary: do not install the dashboard service
#   --no-tick        with --binary: do not install the tick
#   --with-daemon    from a checkout: ALSO install + start the always-on daemon
#                    (web dashboard + API + MCP) under launchd/systemd. Open
#                    http://localhost:4300. A service file you already have keeps
#                    its settings: only a launcher path that an earlier install
#                    wrote is updated.
#   --with-tick      from a checkout: ALSO install the machine-wide tick, which
#                    fires schedules and backup every minute (--with-cron is the
#                    same). macOS: a LaunchAgent; Linux: a crontab line.
#   --switch         with the daemon: also when a dashboard is running here
#                    from another checkout (refused without it)
#
# Env:
#   SEEYOURAI_BINDIR     default bindir
#   SEEYOURAI_HOME       where bots and state live (default ~/.seeyourai)
#   SEEYOURAI_PORT       daemon port (default 4300)
#   SEEYOURAI_NO_PATH=1  don't edit your shell rc; just print the PATH line
#   SEEYOURAI_NO_LOAD=1  write the service and tick files, don't start them
#   SEEYOURAI_GIT_STUB   where macOS's placeholder git is (default /usr/bin/git)
#   SEEYOURAI_TTY        the terminal to ask on (default: the one it is run in)
#   SEEYOURAI_TOOL_DIRS  where else to look for tmux, bun and claude
#   SEEYOURAI_RELEASE_URL  with --binary: the folder of release files to
#                        download from (default the GitHub release's)
#   SEEYOURAI_LAUNCHAGENTS, SEEYOURAI_SYSTEMD_USER   where those files go
#
# The tick is one per account. On Linux it is a managed crontab block keyed by a
# fixed marker: if another seeyourai install already wrote it, this replaces its
# line. On macOS the LaunchAgent replaces that block, and is not written over
# another harness home's.

set -eu

# A service and cron run from another directory, and nothing there expands a ~.
abspath() {
  case "$1" in
    "~"|"~/"*) printf '%s\n' "$HOME${1#"~"}" ;;
    /*)        printf '%s\n' "$1" ;;
    *)         printf '%s\n' "$PWD/$1" ;;
  esac
}
[ -z "${SEEYOURAI_HOME:-}" ] || { SEEYOURAI_HOME="$(abspath "$SEEYOURAI_HOME")"; export SEEYOURAI_HOME; }

BINDIR="${SEEYOURAI_BINDIR:-${SEEYOURAI_HOME:-$HOME/.seeyourai}/bin}"
# A home with no agents yet is a new install (it gets "agents answer for themselves" on, below); an existing one keeps its setting.
[ -d "${SEEYOURAI_HOME:-$HOME/.seeyourai}/bots" ] && NEW_INSTALL=0 || NEW_INSTALL=1
[ -e "${SEEYOURAI_HOME:-$HOME/.seeyourai}/auth" ] && SIGN_IN_SEEN=1 || SIGN_IN_SEEN=0
MODE=""
DO_TICK=""
DO_DAEMON=""
SWITCH=0
RELEASE=""
WORKER=0

while [ $# -gt 0 ]; do
  case "$1" in
    --bindir)     BINDIR="${2:?--bindir needs a path}"; shift 2 ;;
    --compiled)   MODE="compiled"; shift ;;
    --binary)     MODE="binary"; shift ;;
    --version)    RELEASE="${2:?--version needs a release, like v2026.12.1}"; shift 2 ;;
    --with-tick|--with-cron) DO_TICK=1; shift ;;
    --no-tick)    DO_TICK=0; shift ;;
    --with-daemon) DO_DAEMON=1; shift ;;
    --no-daemon)  DO_DAEMON=0; shift ;;
    --switch)     SWITCH=1; shift ;;
    --worker)     WORKER=1; shift ;;
    -h|--help)    awk 'NR>1 && !/^#/{exit} NR>1{sub(/^# ?/,""); print}' "$0"; exit 0 ;;
    *) echo "install: unknown arg '$1'" >&2; exit 1 ;;
  esac
done
BINDIR="$(abspath "$BINDIR")"

# This checkout's root holds src/, bin/, VERSION, and .agents/skills together. A binary
# install has none: piped from curl, there is no script file and no checkout at all.
SELF="${BASH_SOURCE[0]:-}"
ROOT="$(cd "$(dirname "${SELF:-.}")" && pwd)"
if [ -z "$MODE" ]; then
  if [ -n "$SELF" ] && [ -f "$ROOT/src/cli.ts" ]; then MODE="dev"; else MODE="binary"; fi
fi
# A binary install is the whole thing: the dashboard service and the tick come with it.
# From a checkout they are asked for, so a second checkout never takes them over unasked.
if [ "$MODE" = binary ]; then ON=1; else ON=0; fi
DO_DAEMON="${DO_DAEMON:-$ON}"
DO_TICK="${DO_TICK:-$ON}"
[ "$WORKER" = 0 ] || [ "$MODE" = binary ] || { echo "install: --worker is for --binary" >&2; exit 1; }
[ -z "$RELEASE" ] || [ "$MODE" = binary ] || { echo "install: --version is for --binary" >&2; exit 1; }
# A release tag, with or without its v: the pattern is RELEASE_TAG in src/lib/core/release-version.ts.
if [ -n "$RELEASE" ]; then
  case "$RELEASE" in v*) ;; *) RELEASE="v$RELEASE" ;; esac
  [[ "$RELEASE" =~ ^v20[0-9]{2}\.([1-9]|1[0-2])\.[1-9][0-9]*(-beta\.[1-9][0-9]*)?$ ]] ||
    { echo "install: --version takes a release, like v2026.12.1 or 2026.12.1 (not '${RELEASE#v}'); nothing was installed" >&2; exit 1; }
fi

if [ "$MODE" != binary ]; then
  [ -f "$ROOT/src/cli.ts" ]     || { echo "install: can't find src/cli.ts under $ROOT" >&2; exit 1; }
  [ -f "$ROOT/bin/seeyourai" ]   || { echo "install: can't find bin/seeyourai under $ROOT" >&2; exit 1; }
  [ -f "$ROOT/VERSION" ]        || { echo "install: can't find VERSION at $ROOT" >&2; exit 1; }
fi

# Where tools are when they are not on PATH; the installers of bun, claude and Linuxbrew
# can leave them off a new account's PATH. The command, doctor and the tick look in the same
# folders: this is the list in src/lib/system/tool-dirs.ts, and a test holds the two equal.
TOOL_HOME_DIRS=".local/bin .bun/bin .linuxbrew/bin"
TOOL_DIRS="/opt/homebrew/bin /usr/local/bin /home/linuxbrew/.linuxbrew/bin"
SHELL_PATH="$PATH"
add_tool_dir() {
  if [ -d "$1" ]; then case ":$PATH:" in *":$1:"*) ;; *) PATH="$PATH:$1" ;; esac; fi
}
for d in $TOOL_HOME_DIRS; do add_tool_dir "$HOME/$d"; done
for d in ${SEEYOURAI_TOOL_DIRS-$TOOL_DIRS}; do add_tool_dir "$d"; done
export PATH

# Homebrew's own install command, and where it puts brew: as in src/lib/system/tool-dirs.ts.
HOMEBREW_INSTALL='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
brew_home() { if [ "$(uname -m)" = arm64 ]; then echo /opt/homebrew; else echo /usr/local; fi; }

# How to install it here: the same as howToInstall in src/lib/system/tool-dirs.ts.
how_to_get() {
  case "$1" in
    bun)    echo "curl -fsSL https://bun.sh/install | bash"; return ;;
    claude) echo "curl -fsSL https://claude.ai/install.sh | bash"; return ;;
  esac
  if [ "$(uname)" = Darwin ]; then
    if [ "$1" = git ]; then echo "xcode-select --install"
    elif command -v brew >/dev/null 2>&1; then echo "brew install $1"
    else
      echo "Homebrew (the package manager for macOS, https://brew.sh) is not on this Mac. Install it first:  $HOMEBREW_INSTALL"
      echo "           then:  $(brew_home)/bin/brew install $1"
    fi
    return
  fi
  if command -v brew >/dev/null 2>&1; then echo "brew install $1"
  elif command -v apt-get >/dev/null 2>&1; then echo "sudo apt-get install -y $1"
  elif command -v dnf >/dev/null 2>&1; then echo "sudo dnf install -y $1"
  elif command -v yum >/dev/null 2>&1; then echo "sudo yum install -y $1"
  elif command -v pacman >/dev/null 2>&1; then echo "sudo pacman -S --noconfirm $1"
  elif command -v zypper >/dev/null 2>&1; then echo "sudo zypper install -y $1"
  elif command -v apk >/dev/null 2>&1; then echo "sudo apk add $1"
  else echo "install $1 with your package manager"; fi
}
# A tool found only in one of those folders: a terminal will not find it by itself.
note_path() {
  local at
  (PATH="$SHELL_PATH"; command -v "$1" >/dev/null) && return 0
  at="$(command -v "$1")"
  case "$1" in bun|claude) echo "note: $1 is in $(dirname "$at"), which is not on your PATH. To use it in a terminal, add to your shell's startup file:  export PATH=\"$(dirname "$at"):\$PATH\"" ;; esac
}
# All of them at once. Only bun is needed to install from a checkout (a binary needs
# none); a bot needs the rest. What is missing is said again at the end.
TOOLS="bun tmux claude git"
[ "$MODE" != binary ] || TOOLS="tmux claude git"
MISSING=""
# macOS has a placeholder /usr/bin/git that only offers Apple's developer tools when run.
# `xcode-select -p` says whether they are there without opening that window.
GIT_STUB="${SEEYOURAI_GIT_STUB:-/usr/bin/git}"
# Questions go to the terminal itself: piped from curl, stdin is this script.
# By its own name (/dev/ttys012), not /dev/tty: Bun cannot wait for keys on /dev/tty on a Mac, so a
# question there crashed, and what was typed next was shown.
own_tty() {
  local t
  t="$(ps -o tty= -p $$ 2>/dev/null | tr -d ' ')"
  case "$t" in ''|*[!A-Za-z0-9/]*) ;; *) if [ -c "/dev/$t" ]; then echo "/dev/$t"; return; fi ;; esac
  echo /dev/tty
}
TTY_DEV="${SEEYOURAI_TTY:-$(own_tty)}"
# Automation can have a terminal and nobody at it: it says so with CI or NONINTERACTIVE, and is asked nothing.
has_tty() { [ -z "${CI:-}${NONINTERACTIVE:-}" ] && [ -r "$TTY_DEV" ] && [ -w "$TTY_DEV" ] && ( : < "$TTY_DEV" ) 2>/dev/null; }

only_git_stub() {
  [ "$(uname -s)" = Darwin ] && [ "$(type -a -P git | grep -vxF "$GIT_STUB" | head -1)" = "" ] && ! xcode-select -p >/dev/null 2>&1
}
# At a terminal the installer offers to get it itself further down, and what is still missing is said at the end.
get_it() { has_tty || printf ' Get it:  %s' "$(how_to_get "$1")"; }
for tool in $TOOLS; do
  if [ "$tool" = git ] && command -v git >/dev/null 2>&1 && only_git_stub; then
    MISSING="$MISSING git"
    echo "warn: git here is only Apple's placeholder: the command line developer tools are not installed.$(get_it git)" >&2
  elif command -v "$tool" >/dev/null; then
    note_path "$tool"
  elif [ "$tool" = bun ]; then
    echo "install: bun is required. Get it:  $(how_to_get bun)" >&2
  else
    MISSING="$MISSING $tool"
    echo "warn: '$tool' was not found; an agent will not start without it.$(get_it "$tool")" >&2
  fi
done
[ "$MODE" = binary ] || command -v bun >/dev/null 2>&1 || exit 1

# --binary: the release's file for this machine (its gzip copy when the release has one,
# decompressed here), downloaded beside where it goes and checked against the release's
# SHA256SUMS: the copy against its line, and the binary against its own. It is put in place further down.
DOWNLOADED=""
SUMS=""
sum_of() {   # $1 = a release file: its sha256 in SHA256SUMS, or nothing
  awk -v f="$1" '$2 == f || $2 == "*" f { print $1 }' "$SUMS" | head -1
}
sha256_of() {   # $1 = file
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}
fetch_binary() {
  local asset base want got gzwant GZ_ONLY=""
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64")              asset=seeyourai-darwin-arm64 ;;
    "Linux x86_64"|"Linux amd64") asset=seeyourai-linux-x64 ;;
    *) echo "install: no release binary for $(uname -s) $(uname -m); install from a checkout instead (docs/INSTALL.md)" >&2; exit 1 ;;
  esac
  if [ -n "${SEEYOURAI_RELEASE_URL:-}" ]; then base="${SEEYOURAI_RELEASE_URL%/}"
  elif [ -n "$RELEASE" ]; then base="https://github.com/seeyourai/seeyourai/releases/download/$RELEASE"
  else base="https://github.com/seeyourai/seeyourai/releases/latest/download"; fi
  command -v curl >/dev/null 2>&1 || { echo "install: curl is needed to download the release" >&2; exit 1; }
  mkdir -p "$BINDIR"
  DOWNLOADED="$BINDIR/.seeyourai.download.$$"
  SUMS="$DOWNLOADED.sums"
  trap 'rm -f "$DOWNLOADED" "$DOWNLOADED.gz" "$DOWNLOADED.sign" "$SUMS"' EXIT
  curl -fsSL -o "$SUMS" "$base/SHA256SUMS" || { echo "install: could not download $base/SHA256SUMS" >&2; exit 1; }
  want="$(sum_of "$asset")"
  # The release's gzip copy of the binary is about half the download. An older release has
  # none, and a machine with no gzip takes the binary itself.
  gzwant="$(sum_of "$asset.gz")"
  if [ -n "$gzwant" ] && command -v gzip >/dev/null 2>&1; then
    echo "downloading $asset.gz${RELEASE:+ ($RELEASE)} from ${base}…"
    if curl -fsSL -o "$DOWNLOADED.gz" "$base/$asset.gz"; then
      got="$(sha256_of "$DOWNLOADED.gz")"
      [ "$got" = "$gzwant" ] || { echo "install: $asset.gz does not match SHA256SUMS (got $got, expected $gzwant); nothing was installed" >&2; exit 1; }
      gzip -dc "$DOWNLOADED.gz" > "$DOWNLOADED" || { echo "install: could not decompress $asset.gz; nothing was installed" >&2; exit 1; }
      rm -f "$DOWNLOADED.gz"
      # Without the binary's own line, the copy's checksum is the check.
      if [ -z "$want" ]; then want="$gzwant"; GZ_ONLY=1; fi
    elif [ -n "$want" ]; then
      echo "note: could not download $base/$asset.gz; downloading $asset instead" >&2
      gzwant=""
    else
      echo "install: could not download $base/$asset.gz" >&2; exit 1
    fi
  else
    gzwant=""
  fi
  if [ -z "$gzwant" ]; then
    echo "downloading $asset${RELEASE:+ ($RELEASE)} from ${base}…"
    [ -n "$want" ] || { echo "install: SHA256SUMS has no line for $asset" >&2; exit 1; }
    curl -fsSL -o "$DOWNLOADED" "$base/$asset" || { echo "install: could not download $base/$asset" >&2; exit 1; }
  fi
  if [ -z "$GZ_ONLY" ]; then
    got="$(sha256_of "$DOWNLOADED")"
    [ "$got" = "$want" ] || { echo "install: $asset does not match SHA256SUMS (got $got, expected $want); nothing was installed" >&2; exit 1; }
  fi
  chmod 755 "$DOWNLOADED"
  echo "checksum: ok ($want)"
  # Apple silicon runs nothing unsigned. The release is built on Linux; should its ad-hoc
  # signature not hold here, sign it ad hoc (what the compiler does on a Mac).
  if [ "$asset" = seeyourai-darwin-arm64 ] && command -v codesign >/dev/null 2>&1 && ! codesign -v "$DOWNLOADED" 2>/dev/null; then
    codesign --sign - --force "$DOWNLOADED" >/dev/null 2>&1 && echo "signed: ad hoc, for this Mac" ||
      echo "warn: could not sign $asset; macOS may refuse to run it" >&2
  fi
  # Where this Mac's owner turned it on (`seeyourai signing on`), sign with its own identity too, so macOS keeps the
  # privacy answers across updates. sign-for-mac signs a copy, runs it, and says so; only then it replaces the download.
  if [ "$asset" = seeyourai-darwin-arm64 ] && grep -q '"macSigning": *true' "${SEEYOURAI_HOME:-$HOME/.seeyourai}/computer-settings.json" 2>/dev/null; then
    cp -p "$DOWNLOADED" "$DOWNLOADED.sign" && "$DOWNLOADED" internal sign-for-mac "$DOWNLOADED.sign" &&
      mv -f "$DOWNLOADED.sign" "$DOWNLOADED" || echo "warn: could not sign it with this Mac's identity; macOS may ask about privacy again after this update" >&2
    rm -f "$DOWNLOADED.sign"
  fi
}
[ "$MODE" != binary ] || fetch_binary
SYA_BIN="$DOWNLOADED"   # the binary, until it is moved into place

# The harness's own files, for what follows: from the checkout, or out of the binary.
harness_file() {   # $1 = path in the repository
  if [ "$MODE" = binary ]; then "$SYA_BIN" internal asset "$1"; else printf '%s\n' "$ROOT/$1"; fi
}

ensure_on_path() {   # $1 = bindir — wire it into the shell rc (idempotent).
  local bindir="$1"
  case ":$PATH:" in *":$bindir:"*) return 0 ;; esac
  if [ "${SEEYOURAI_NO_PATH:-}" = "1" ]; then
    echo "note: $bindir is not on your PATH — add:  export PATH=\"$bindir:\$PATH\""
    return 0
  fi
  # Which files a shell reads differs: an interactive bash that is not a login shell (a tmux
  # pane, a terminal window on Linux) reads .bashrc only; a login bash reads .bash_profile or
  # .profile, and only some of those source .bashrc. So bash gets .bashrc AND the login file.
  local rcs=""
  case "${SHELL:-}" in
    *zsh)  rcs="$HOME/.zshrc" ;;
    *bash) if [ -f "$HOME/.bash_profile" ]; then rcs="$HOME/.bashrc $HOME/.bash_profile"; else rcs="$HOME/.bashrc $HOME/.profile"; fi ;;
    *)     if [ -f "$HOME/.zshrc" ]; then rcs="$HOME/.zshrc"; else rcs="$HOME/.profile"; fi ;;
  esac
  local rc
  for rc in $rcs; do
    if [ -f "$rc" ] && grep -qF "$bindir" "$rc" 2>/dev/null; then
      echo "PATH: $bindir already in $rc  (new shell, or: source $rc)"
    elif printf '\n# added by seeyourai install — CLI + per-bot join aliases\nexport PATH="%s:$PATH"\n' "$bindir" >> "$rc" 2>/dev/null; then
      echo "PATH: added $bindir to $rc  (new shell, or: source $rc)"
    else
      echo "note: couldn't write $rc — add manually:  export PATH=\"$bindir:\$PATH\""
    fi
  done
}

# The launcher an existing service file runs, as it is spelled there.
service_launcher() {   # $1 = file, $2 = plist|unit
  if [ "$2" = plist ]; then sed -n 's/.*exec "\([^"]*\/seeyourai\)" internal daemon.*/\1/p' "$1"
  else sed -n 's/^ExecStart="\{0,1\}\([^"]*\/seeyourai\)"\{0,1\} internal daemon.*/\1/p' "$1"; fi | head -1
}

# The same as a plain path.
launcher_path() {   # $1 = as spelled, $2 = plist|unit
  local abs
  case "$1" in
    '$HOME'/*) abs="$HOME${1#\$HOME}" ;;
    %h/*)      abs="$HOME${1#%h}" ;;
    *)         abs="$1" ;;
  esac
  if [ "$2" = plist ]; then abs="$(printf '%s' "$abs" | sed -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&amp;/\&/g')"
  else abs="$(printf '%s' "$abs" | sed -e 's/%%/%/g')"; fi
  printf '%s\n' "$abs"
}

# The checkout a launcher runs; nothing if it is not a link into one.
checkout_of() {   # $1 = launcher
  local to; to="$(readlink "$1" 2>/dev/null)" || return 0
  case "$to" in */bin/seeyourai|*/dist/seeyourai) (cd "$(dirname "$to")/.." 2>/dev/null && pwd -P) || true ;; esac
}

# A dashboard that runs from another checkout is somebody's: it, and every bot of
# this account, would be on this one from then on. Asked before anything is changed.
refuse_to_switch() {
  local file kind cur at
  case "$(uname -s)" in
    Darwin) file="${SEEYOURAI_LAUNCHAGENTS:-$HOME/Library/LaunchAgents}/ai.seeyour.daemon.plist"; kind=plist
            launchctl list ai.seeyour.daemon >/dev/null 2>&1 || return 0 ;;
    Linux)  file="${SEEYOURAI_SYSTEMD_USER:-$HOME/.config/systemd/user}/seeyourai-daemon.service"; kind=unit
            systemctl --user is-active --quiet seeyourai-daemon >/dev/null 2>&1 || return 0 ;;
    *) return 0 ;;
  esac
  [ -f "$file" ] || return 0
  cur="$(service_launcher "$file" "$kind" 2>/dev/null)" || cur=""
  [ -n "$cur" ] || return 0
  at="$(checkout_of "$(launcher_path "$cur" "$kind")")"
  if [ -z "$at" ] || [ "$at" = "$(cd "$ROOT" && pwd -P)" ]; then return 0; fi
  echo "install: a dashboard is running here from another checkout: $at" >&2
  local to="$ROOT"; [ "$MODE" != binary ] || to="the release binary"
  echo "install: this would switch it, and the agents of this account, to $to. Nothing was changed." >&2
  if [ "$MODE" = binary ]; then
    echo "install: to switch, run this again with --switch. To install the command and leave that dashboard alone: --no-daemon" >&2
  else
    echo "install: to update that one, use its own ./install.sh. To switch: ./install.sh --with-daemon --switch" >&2
  fi
  exit 1
}
# The service is one per account. Another harness home's is not this one's to rewrite.
refuse_other_home() {
  local why alone
  if [ "$MODE" = binary ]; then why="$("$SYA_BIN" internal daemon-unit 2>/dev/null)" || why=""
  else why="$(bun "$ROOT/src/service/daemon-unit.ts" 2>/dev/null)" || why=""; fi
  [ -n "$why" ] || return 0
  echo "install: $why Nothing was changed." >&2
  echo "install: if you are updating that one, set its SEEYOURAI_HOME and run this again." >&2
  alone="without --with-daemon"; [ "$MODE" != binary ] || alone="with --no-daemon"
  echo "install: $alone this installs the command alone; 'seeyourai dashboard --port N' is a dashboard for this home. To give this home the service instead, move that file away first." >&2
  exit 1
}
if [ "$DO_DAEMON$SWITCH" = 10 ] && [ "${SEEYOURAI_NO_LOAD:-}" != 1 ]; then refuse_to_switch; fi
if [ "$DO_DAEMON" = 1 ]; then refuse_other_home; fi

# Runtime deps (bun reads them from src/ at run time). Always run it: a checkout
# moved to a newer release can need more than the node_modules it already has.
if [ "$MODE" != binary ]; then
  echo "installing dependencies (bun install)…"
  if ! DEPS="$( cd "$ROOT" && bun install --frozen-lockfile 2>&1 )"; then
    printf '%s\n' "$DEPS" >&2
    echo "install: bun install failed in $ROOT (output above)" >&2
    exit 1
  fi
fi

mkdir -p "$BINDIR"

if [ "$MODE" = "binary" ]; then
  # Over the old command, link or file, in one rename.
  mv -f "$DOWNLOADED" "$BINDIR/seeyourai"
  SYA_BIN="$BINDIR/seeyourai"
  echo "installed: $BINDIR/seeyourai (one binary; update it with: seeyourai update)"
  # The same release's Android app, for the dashboard to offer the phone (checked against the
  # same SHA256SUMS). Never a reason for the install to fail.
  "$SYA_BIN" update --app 2>&1 || true
elif [ "$MODE" = "compiled" ]; then
  OUT="$ROOT/dist/seeyourai"
  mkdir -p "$ROOT/dist"
  echo "building standalone binary…"
  ( cd "$ROOT" && bun scripts/build.ts --outfile "$OUT" >/dev/null )
  ln -sf "$OUT" "$BINDIR/seeyourai"
  echo "compiled: $OUT"
  echo "linked:   $BINDIR/seeyourai -> $OUT"
else
  # Point at the opaque launcher (stable path), not src/cli.ts directly, so a
  # later swap to a compiled binary needs no change here or in the service.
  # Services and cron run it too.
  chmod +x "$ROOT/bin/seeyourai"
  ln -sf "$ROOT/bin/seeyourai" "$BINDIR/seeyourai"
  echo "dev-linked: $BINDIR/seeyourai -> $ROOT/bin/seeyourai (runs src/cli.ts; edits are live)"
fi

# A brand pack's optional `command` (brand/README.md): a second name for seeyourai, linked next to
# it. seeyourai itself always stays, and a real file or folder of that name is never replaced.
# The pack is SEEYOURAI_BRAND (a folder, or an id of brand/<id> in this checkout).
brand_alias() {
  local pack="${SEEYOURAI_BRAND:-}" ALIAS
  [ -n "$pack" ] || return 0
  case "$pack" in /*) ;; *) pack="$ROOT/brand/$pack" ;; esac
  [ -f "$pack/brand.json" ] || return 0
  ALIAS="$(sed -n 's/.*"command"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$pack/brand.json" | head -1)"
  [[ "$ALIAS" =~ ^[a-z][a-z0-9-]{0,31}$ ]] || return 0
  [ "$ALIAS" != seeyourai ] || return 0
  if [ -e "$BINDIR/$ALIAS" ] && [ ! -L "$BINDIR/$ALIAS" ]; then
    echo "install: $BINDIR/$ALIAS is not a link, so the '$ALIAS' command was not added" >&2; return 0
  fi
  ln -sfn seeyourai "$BINDIR/$ALIAS" || return 0
  echo "alias:    $BINDIR/$ALIAS -> seeyourai"
}
brand_alias

ensure_on_path "$BINDIR"

# Install + start the single always-on daemon (web dashboard + API + MCP) under
# the OS service manager, so it's up in the background like any daemon.
# SEEYOURAI_NO_LOAD=1 installs the unit file but skips starting it (for tests).

# A value as it must be spelled inside a service file.
escape_for() {   # $1 = plist|unit, $2 = value
  if [ "$1" = plist ]; then printf '%s' "$2" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
  else printf '%s' "$2" | sed -e 's/%/%%/g'; fi
}

# The service file for this install, on stdout: the template with the launcher
# path this install used, and the overrides it was run with (a service inherits
# none of your shell).
render_service() {   # $1 = template, $2 = plist|unit
  local var val extra="" tab=$'\t'
  for var in $SERVICE_VARS; do
    val="${!var:-}"; [ -n "$val" ] || continue
    val="$(escape_for "$2" "$val")"
    if [ "$2" = plist ]; then extra="$extra    <key>$var</key><string>$val</string>$tab"
    else extra="$extra""Environment=\"$var=$val\"$tab"; fi
  done
  local launcher=""
  [ "$BINDIR" = "$HOME/.seeyourai/bin" ] || launcher="$(escape_for "$2" "$BINDIR/seeyourai")"
  # awk with literal matching: macOS still ships bash 3.2, whose ${x/a/b} can't
  # take these strings. Values reach it through the environment, unescaped.
  LAUNCHER="$launcher" EXTRA="$extra" awk -v kind="$2" '
    BEGIN {
      n = split(ENVIRON["EXTRA"], add, "\t")
      old = (kind == "plist") ? "$HOME/.seeyourai/bin/seeyourai" : "%h/.seeyourai/bin/seeyourai"
      at = (kind == "plist") ? "<key>PATH</key>" : "ExecStart="
    }
    index($0, at) && !/^#/ { for (i = 1; i < n; i++) print add[i] }
    {
      new = ENVIRON["LAUNCHER"]
      p = index($0, old)
      if (new != "" && p && !/^#/) {
        if (kind == "unit") new = "\"" new "\""
        $0 = substr($0, 1, p - 1) new substr($0, p + length(old))
      }
      print
    }' "$1"
}

# An existing service file holds settings made by hand (who may reach the
# dashboard, for one), so it is never rewritten from the template. Its launcher
# path is updated if an earlier install put it there: a link into a checkout, or
# one that is gone.
keep_service() {   # $1 = file, $2 = plist|unit
  local cur abs new quote="" names var tmp
  echo "daemon: kept your $1, which is not what this install would write; its settings are unchanged"
  if [ "$2" = plist ]; then names="$(sed -n 's/.*<key>\([A-Z][A-Z0-9_]*\)<\/key>.*/\1/p' "$1" 2>/dev/null | sort -u | tr '\n' ' ')"
  else names="$(sed -n 's/^Environment="\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$1" 2>/dev/null | sort -u | tr '\n' ' ')"; fi
  [ -z "$names" ] || echo "daemon: environment kept: $names"
  for var in $SERVICE_VARS; do
    [ -z "${!var:-}" ] || grep -qF "$(escape_for "$2" "${!var}")" "$1" 2>/dev/null ||
      echo "daemon: note — $var=${!var} is set here but not in that file; add it there if the daemon should use it"
  done
  echo "daemon: for a fresh file, move that one away and run this again"

  cur="$(service_launcher "$1" "$2" 2>/dev/null)" || cur=""
  [ -n "$cur" ] || { echo "daemon: note — that file does not run a seeyourai launcher this recognises, so check what it runs"; return 0; }
  abs="$(launcher_path "$cur" "$2")"
  [ "$abs" != "$BINDIR/seeyourai" ] || return 0
  new="$(escape_for "$2" "$BINDIR/seeyourai")"
  if [ -L "$1" ] || { [ -e "$abs" ] && case "$(readlink "$abs" 2>/dev/null)" in */bin/seeyourai|*/dist/seeyourai) false ;; esac; }; then
    echo "daemon: note — it runs $cur, not the $BINDIR/seeyourai just installed; change it if you want this one"
    return 0
  fi
  case "$2 $BINDIR" in "unit "*[[:space:]]*) grep -qF "ExecStart=\"" "$1" || quote='"' ;; esac
  tmp="$1.new.$$"
  cp -p "$1" "$tmp"   # keeps its mode
  OLD="$cur" NEW="$quote$new$quote" awk '
    { p = index($0, ENVIRON["OLD"]); if (p && index($0, "internal daemon")) $0 = substr($0, 1, p - 1) ENVIRON["NEW"] substr($0, p + length(ENVIRON["OLD"])); print }' "$1" > "$tmp"
  mv -f "$tmp" "$1"
  echo "daemon: its launcher path is now $BINDIR/seeyourai (was $cur)"
}

SERVICE_VARS="SEEYOURAI_HOME SEEYOURAI_PORT SEEYOURAI_APP_PORT SEEYOURAI_TLS_PORT"

write_service() {   # $1 = template, $2 = destination, $3 = plist|unit
  if [ ! -e "$2" ] && [ ! -L "$2" ]; then
    render_service "$1" "$3" > "$2"
    echo "daemon: installed $2"
  elif render_service "$1" "$3" | cmp -s - "$2"; then
    echo "daemon: $2 is already current"
  else
    keep_service "$2" "$3"
  fi
}

# The service file is in place but nothing runs it. The rest of the install still
# goes on; its exit code says this failed.
DAEMON_FAILED=0
DAEMON_STATE="skipped"   # for the summary at the end
daemon_not_started() {   # $1 = what was run, $2 = its output
  DAEMON_FAILED=1
  DAEMON_STATE="NOT started (see above)"
  echo "daemon: NOT started: $1 failed${2:+: $2}" >&2
}

# No service manager to run it (a container, WSL without systemd, a minimal VM): the dashboard
# runs as a background process. `seeyourai daemon start` does that, and says how it is kept up.
start_background() {   # $1 = why
  local out
  echo "daemon: $1 It runs as a background process instead."
  if out="$("$BINDIR/seeyourai" daemon start 2>&1)"; then
    printf '%s\n' "$out" | sed 's/^/daemon: /'
    DAEMON_STATE="running as a background process (no service manager here; seeyourai daemon start starts it again)"
  else daemon_not_started "seeyourai daemon start" "$out"; fi
}

# Can systemd --user be asked at all? Not in a container, WSL without systemd, or a minimal
# VM: there is no user bus. The same question as userServicesUp in src/service/service-manager.ts.
user_systemd_up() {
  command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

# A `seeyourai` command run before the service existed starts the daemon by
# itself. That one holds the port, and the service can't take over until it exits.
warn_stray_daemon() {
  local port="${SEEYOURAI_PORT:-4300}" pid
  curl -fsS -m 2 "http://localhost:$port/healthz" 2>/dev/null | grep -q '"seeyourai"' || return 0
  pid="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -1)"
  echo "daemon: note — port $port is already served by a daemon started by hand or by an earlier command${pid:+ (pid $pid)}."
  echo "daemon: stop it so the service can take the port:  kill ${pid:-<pid>}"
}

install_daemon() {
  case "$(uname -s)" in
    Darwin)
      local dir="${SEEYOURAI_LAUNCHAGENTS:-$HOME/Library/LaunchAgents}"
      mkdir -p "$dir"
      [ "${SEEYOURAI_NO_LOAD:-}" = "1" ] || [ -f "$dir/ai.seeyour.daemon.plist" ] || warn_stray_daemon
      write_service "$(harness_file src/templates/services/macos/ai.seeyour.daemon.plist.example)" "$dir/ai.seeyour.daemon.plist" plist
      if [ "${SEEYOURAI_NO_LOAD:-}" != "1" ]; then
        launchctl unload "$dir/ai.seeyour.daemon.plist" 2>/dev/null || true
        # load's exit code only reports bad usage, so ask whether the job is there.
        local out
        if out="$(launchctl load -w "$dir/ai.seeyour.daemon.plist" 2>&1)" && launchctl list ai.seeyour.daemon >/dev/null 2>&1
        then echo "daemon: launched (launchctl)"; DAEMON_STATE="running as a service (launchd)"
        else daemon_not_started "launchctl load" "$out"; fi
      else DAEMON_STATE="service written, not started (SEEYOURAI_NO_LOAD=1)"
      fi ;;
    Linux)
      if [ "${SEEYOURAI_NO_LOAD:-}" != "1" ] && ! user_systemd_up; then
        NO_USER_SYSTEMD=1
        start_background "this machine has no working systemd --user (a container, WSL without systemd, or a minimal VM?), so the dashboard cannot be a service here."
        return
      fi
      local dir="${SEEYOURAI_SYSTEMD_USER:-$HOME/.config/systemd/user}"
      mkdir -p "$dir"
      [ "${SEEYOURAI_NO_LOAD:-}" = "1" ] || [ -f "$dir/seeyourai-daemon.service" ] || warn_stray_daemon
      write_service "$(harness_file src/templates/services/linux/seeyourai-daemon.service.example)" "$dir/seeyourai-daemon.service" unit
      if [ "${SEEYOURAI_NO_LOAD:-}" != "1" ]; then
        local out
        if out="$(systemctl --user daemon-reload 2>&1 && systemctl --user enable --now seeyourai-daemon 2>&1)"
        then echo "daemon: enabled (systemd --user)"; DAEMON_STATE="running as a service (systemd --user)"
        else daemon_not_started "systemctl --user enable --now" "$out"; fi
      else DAEMON_STATE="service written, not started (SEEYOURAI_NO_LOAD=1)"
      fi ;;
    *) start_background "there is no service manager this knows on $(uname -s)." ;;
  esac
}

# The per-bot service templates in src/templates/services/ are copied by hand, so they can't follow this.
if [ "$BINDIR" != "$HOME/.seeyourai/bin" ] || [ "${SEEYOURAI_HOME:-$HOME/.seeyourai}" != "$HOME/.seeyourai" ]; then
  echo "note: in a per-agent service file from src/templates/services/, use the command $BINDIR/seeyourai${SEEYOURAI_HOME:+ and set SEEYOURAI_HOME=$SEEYOURAI_HOME}"
fi

NO_USER_SYSTEMD=0
if [ "$DO_DAEMON" = "1" ]; then
  install_daemon
else
  if [ "$MODE" = binary ]; then echo "daemon: skipped (--no-daemon)"; DAEMON_STATE="skipped (--no-daemon); any seeyourai command starts it in the background"
  else echo "daemon: skipped (run with --with-daemon to auto-start the dashboard+API+MCP service)"; DAEMON_STATE="skipped (--with-daemon makes it a service); any seeyourai command starts it in the background"; fi
fi

# Schedules run from the dashboard daemon. install-cron (now `seeyourai background on`) installs
# its service and starts it. Only a Linux without user services gets a crontab line instead.
TICK_STATE="skipped"
if [ "$DO_TICK" = "1" ]; then
  if MSG="$("$BINDIR/seeyourai" install-cron 2>&1)"; then echo "tick: $MSG"; TICK_STATE="every minute"
  else
    echo "tick: (skipped) $MSG" >&2
    TICK_STATE="NOT installed: ${MSG#seeyourai: }. Schedules and backup do not run until it is: seeyourai install-cron"
  fi
elif [ "$MODE" = binary ]; then
  echo "tick: skipped (--no-tick; schedules and backup do not run until: seeyourai install-cron)"
  TICK_STATE="skipped (--no-tick): seeyourai install-cron installs it"
else
  echo "tick: skipped (run with --with-tick to install the machine tick; schedules do not fire without it)"
  TICK_STATE="skipped (--with-tick installs it)"
fi

# On a machine you SSH into, systemd ends a user's services at logout unless linger is on.
LINGER=""
if [ "$(uname -s)" = Linux ] && [ "$DO_DAEMON" = 1 ] && [ "$NO_USER_SYSTEMD" = 0 ] && [ "${SEEYOURAI_NO_LOAD:-}" != 1 ] && command -v loginctl >/dev/null 2>&1; then
  LINGER="$(loginctl show-user "${USER:-$(id -un)}" -p Linger 2>/dev/null)" || LINGER=""
fi

# New macOS install: agents answer for themselves in privacy warnings (seeyourai responsibility).
if [ "$NEW_INSTALL" = 1 ] && [ "$(uname -s)" = Darwin ] && [ -x "$BINDIR/seeyourai" ]; then
  "$BINDIR/seeyourai" responsibility on >/dev/null 2>&1 || true
fi

# With a terminal, what is missing is offered with one yes: exactly the commands listed, each the
# tool's own. Never sudo from here (Homebrew's installer asks for the password itself), so a Linux
# package that needs it stays advice. No terminal, or no yes: nothing is run. Asked with --worker
# and --no-daemon too: agents and jobs on those computers need the tools.
# Ctrl-C here is a "no" for what is left: the program is already in, so the rest still happens.
NL='
'
offer_tools() {
  local cmds="" tool brew="" homebrew=0 answer="" cmd left="" d stopped=0
  command -v brew >/dev/null 2>&1 && brew=1
  for tool in $MISSING; do   # tmux first: its Homebrew brings the developer tools, and git with them
    case "$tool" in
      tmux)
        if [ -z "$brew" ]; then
          [ "$(uname -s)" = Darwin ] || continue
          homebrew=1
          cmds="$cmds$HOMEBREW_INSTALL$NL"
        fi
        cmds="${cmds}brew install tmux$NL" ;;
      claude) cmds="$cmds$(how_to_get claude)$NL" ;;
      git)
        if [ "$(uname -s)" = Darwin ]; then [ "$homebrew" = 1 ] || cmds="${cmds}xcode-select --install$NL"
        elif [ -n "$brew" ]; then cmds="${cmds}brew install git$NL"; fi ;;
    esac
  done
  [ -n "$cmds" ] || return 0
  echo
  echo "Missing before an agent can start:$MISSING. This installer can run these now, in this order:"
  printf '%s' "$cmds" | sed 's/^/    /'
  [ "$homebrew" = 0 ] || echo "The first installs Homebrew (the package manager for macOS, https://brew.sh); it asks for your Mac password itself."
  trap 'stopped=1' INT
  printf 'Type y and press Return to run them, or just Return to skip: '
  # Read in a subshell, which Ctrl-C ends: bash 3.2 (macOS) goes back to waiting after a trap in its own `read`.
  answer="$(IFS= read -r a < "$TTY_DEV" || true; printf '%s' "$a")" || true
  echo
  case "$stopped$answer" in
    0y|0Y|0yes|0Yes|0YES) ;;
    *)
      trap - INT
      [ "$stopped" = 0 ] || echo "Stopped: none of them was installed."
      return 0 ;;
  esac
  # Read into the loop on fd 3: each command gets the terminal as its input, never this script.
  while IFS= read -r cmd <&3; do
    [ -n "$cmd" ] || continue
    echo "running: $cmd"
    /bin/bash -c "set -o pipefail; $cmd" < "$TTY_DEV" 3<&- || [ "$stopped" = 1 ] || echo "warn: that did not finish: $cmd" >&2
    for d in $TOOL_HOME_DIRS; do add_tool_dir "$HOME/$d"; done
    for d in ${SEEYOURAI_TOOL_DIRS-$TOOL_DIRS}; do add_tool_dir "$d"; done
    hash -r
    [ "$stopped" = 0 ] || break
  done 3<<LIST
$cmds
LIST
  trap - INT
  [ "$stopped" = 0 ] || echo "Stopped: the rest was not installed."
  for tool in $MISSING; do
    if command -v "$tool" >/dev/null 2>&1 && ! { [ "$tool" = git ] && only_git_stub; }; then
      note_path "$tool"
    else
      left="$left $tool"
      [ "$tool" != git ] || [ "$(uname -s)" != Darwin ] || echo "note: if Apple's window opened, click Install there; git is ready when it finishes."
    fi
  done
  MISSING="$left"
}
if [ -n "$MISSING" ] && has_tty; then offer_tools; fi

# The summary: what is here, what is still missing, and the next step, whatever happened above.
PORT="${SEEYOURAI_PORT:-4300}"
echo
echo "installed $("$BINDIR/seeyourai" version 2>/dev/null || echo 'seeyourai')"
echo "  command:   $BINDIR/seeyourai"
echo "  dashboard: $DAEMON_STATE"
echo "  tick:      $TICK_STATE"
if [ -n "$MISSING" ]; then
  echo "Still needed before an agent can start:"
  for tool in $MISSING; do printf '  %-8s %s\n' "$tool" "$(how_to_get "$tool")"; done
fi
if [ "$LINGER" = "Linger=no" ]; then
  echo "note: your user services stop when you log out (Linger=no). On a machine you SSH into, keep the dashboard and agents running after logout:  sudo loginctl enable-linger \$USER"
fi
# The dashboard page in this computer's own browser; not over SSH, and not on a Linux with no desktop.
open_page() {   # $1 = url
  [ -z "${SSH_CONNECTION:-}${SSH_TTY:-}" ] || return 1
  case "$(uname -s)" in
    Darwin) command -v open >/dev/null 2>&1 && open "$1" </dev/null >/dev/null 2>&1 ;;
    # In the background: a browser it starts itself can keep it waiting, and must not read this script from the pipe.
    Linux)  [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1 || return 1
            xdg-open "$1" </dev/null >/dev/null 2>&1 & ;;
    *) return 1 ;;
  esac
}

# --worker: join a primary.
WORKER_EXIT=0
if [ "$WORKER" = 1 ]; then
  echo
  if has_tty; then
    "$BINDIR/seeyourai" worker join < "$TTY_DEV" || WORKER_EXIT=$?
  else
    echo "worker: no terminal to ask on. In a terminal on this computer, run:"
    echo "  $BINDIR/seeyourai worker join <primary> <code>"
    echo "(the primary's name or address and the code come from its Computers page, Add worker)"
  fi
fi
# With a terminal and no way to sign in yet, the PIN is chosen here and the page opened. The
# command asks for it and keeps it: it never passes through this script.
PIN=""   # set | skipped | kept (a way to sign in was set while it asked)
trap : INT   # Ctrl-C from here is a skip: everything is installed, and the last lines say what is next
if [ "$DO_DAEMON" = 1 ] && [ "$DAEMON_FAILED" = 0 ] && [ "$WORKER" = 0 ] && [ "${SEEYOURAI_NO_LOAD:-}" != 1 ] &&
   has_tty && "$BINDIR/seeyourai" internal first-pin --check >/dev/null 2>&1; then
  echo
  rc=0
  "$BINDIR/seeyourai" internal first-pin < "$TTY_DEV" > "$TTY_DEV" || rc=$?
  case "$rc" in 0) PIN=set ;; 2) PIN=kept ;; *) PIN=skipped ;; esac
fi
URL="http://localhost:$PORT/setup"
if [ "$PIN" = set ]; then
  # The service was only just started: give it a moment to answer.
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS -m 1 "http://localhost:$PORT/healthz" >/dev/null 2>&1; then break; fi
    sleep 0.5 || true
  done
  if open_page "$URL"; then echo "next: sign in with your PIN on the page that just opened ($URL)"
  else echo "next: open $URL and sign in with your PIN"; fi
else
  echo "next: open $URL (or, in a new terminal: seeyourai setup)"
  # The first page of a new install asks for a PIN that is chosen at a terminal here, so say so before it is opened.
  if [ "$PIN" = skipped ] || { [ "$PIN" != kept ] && [ "$NEW_INSTALL" = 1 ] && [ "$SIGN_IN_SEEN" = 0 ] && [ "$DAEMON_FAILED" = 0 ]; }; then
    echo "  The page asks for a PIN. Choose one first, in a new terminal:  seeyourai auth pin"
  fi
fi
trap - INT
[ "$DAEMON_FAILED" = 0 ] || [ "$WORKER_EXIT" = 0 ] || echo "install: the dashboard did not start (see above). Try: seeyourai daemon start" >&2
[ "$WORKER_EXIT" = 0 ] || { echo "install: installed, but joining the primary did not finish. Run: seeyourai worker join" >&2; exit 1; }
[ "$DAEMON_FAILED" = 0 ] || { echo "install: done, except that the dashboard did not start (see above). Try: seeyourai daemon start" >&2; exit 1; }
