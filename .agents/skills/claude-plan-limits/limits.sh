#!/bin/sh
# Print the current Claude plan windows (5h / 7d / per-model) plus the steer.
#
# SELF-LOCATING ON PURPOSE. This file is symlinked into each bot's
# .claude/skills/ by the watchdog, `seeyourai` is not on a bot session's PATH,
# and SEEYOURAI_DIR is not exported into the session either — so neither a bare
# name nor an env var can be trusted here. `cd -P` resolves through the symlink
# to the real checkout, which also guarantees a bot asks the harness it is
# actually RUNNING rather than whichever one is installed on the machine.
set -e
here=$(cd -P "$(dirname "$0")" && pwd)      # <harness>/.agents/skills/claude-plan-limits
harness=$(cd "$here/../../.." && pwd)
cli="$harness/bin/seeyourai"
# A binary install unpacks this skill under <home>/runtime/<version>/, which has no
# bin/; the CLI is then <home>/bin/seeyourai.
[ -x "$cli" ] || cli="$harness/../../bin/seeyourai"
exec "$cli" limits --advice "$@"
