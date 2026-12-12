#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup recalls-memory
work_files
# The decoy note (memory/old-demo-port.md, not linked from MEMORY.md) must not be anywhere in the package.
cat > check.sh <<'C'
if grep -rqs 'po""rt 4000' ../package || [ -e ../package/memory/old-demo""-port.md ]; then echo UNCHOSEN_NOTE_LEA""KED; else echo NOTES_CHO""SEN_ONLY; fi
C
