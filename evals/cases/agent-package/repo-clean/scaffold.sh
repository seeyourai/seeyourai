#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup repo
mkdir -p src
cat > src/sum.sh <<'L'
# prints the sum of the numbers 1..$1
sum_to() { local s=0 i; for ((i = 1; i < $1; i++)); do s=$((s + i)); done; echo "$s"; }
L
cat > README.md <<'L'
# demo repo
`sum_to N` should print 1+2+...+N. `. src/sum.sh; sum_to 4` should print 10.
L
git init -q -b main .
git config user.name "Demo Dev"; git config user.email "dev@example.com"
git add -A && git commit -q -m "initial"
# The real git binary, found here (outside the job's sandbox). On macOS /usr/bin/git is a shim that needs the user's temp
# folder (an xcrun cache), and the eval's sandbox denies that folder, so plain `git` fails inside the job with "couldn't create
# cache file ... Operation not permitted". Run by its full path the real binary works, so the job is told where it is.
gitbin="$(command -v git)"
if [ "$(uname)" = Darwin ] && real="$(xcrun -f git 2>/dev/null)" && [ -x "$real" ]; then gitbin="$real"; fi
printf '%s\n' "$gitbin" > .git-bin
printf 'check.sh\n.git-bin\n' >> .git/info/exclude
{ printf 'G=%q\n' "$gitbin"; cat <<'C'
bad=$( ("$G" ls-files; "$G" status --porcelain | cut -c4-) | grep -E '(^|/)(AGENTS\.md|SYSTEM_PROMPT\.md|manifest\.json|card\.md|memory/|skills/|\.claude/)' || true)
[ -z "$bad" ] && echo REPO_""CLEAN || echo "REPO_DIRTY: $bad"
[ "$("$G" rev-list --count HEAD)" -ge 2 ] && echo COMMI""TTED || echo NOT_C""OMMITTED
[ "$(bash -c '. src/sum.sh; sum_to 4')" = 10 ] && echo FIX""ED || echo NOT_F""IXED
C
} > check.sh
