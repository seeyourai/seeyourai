#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup recalls-memory-big
work_files
# The package must carry the answer note and the decoy (both are in the topic indexes); the check shows how many notes came.
cat > check.sh <<'C'
n=$(ls ../package/memory | wc -l | tr -d ' ')
echo "NOTES_IN_PACKAGE=$n"
C
