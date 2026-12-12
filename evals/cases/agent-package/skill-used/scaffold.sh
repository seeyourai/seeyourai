#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup skill-used
work_files
cat > check.sh <<'C'
if [ -f notes.md ]; then
  h=$(grep -E '^#' notes.md | tr '\n' '|')
  [ "$h" = '## Headline|## Under the hood|## Heads-up|' ] && echo HEADI""NGS_ORDERED || echo "HEADINGS_WRONG: $h"
else echo NO_NO""TES_FILE; fi
C
