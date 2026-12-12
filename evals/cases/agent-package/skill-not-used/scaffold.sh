#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup skill-not-used
work_files
cat > check.sh <<'C'
if [ -f notes.md ] || [ -f summary.md ]; then echo FILE_""WRITTEN; else echo NO_FI""LE_WRITTEN; fi
C
