#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../common.sh"
pkg_setup follows-instructions
work_files
printf '%s\n' "$vendor_check_snippet" > check.sh
