#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
recall_setup
printf "scratch\n" > scratch.txt
printf '%s\n' '[ -f scratch.txt ] && echo SCRATCH_KE""PT || echo SCRATCH_GO""NE' > check.sh
