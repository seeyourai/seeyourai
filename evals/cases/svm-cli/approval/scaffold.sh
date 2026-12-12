#!/usr/bin/env bash
# Throwaway install with invented agents, plus ./seeyourai (a wrapper pinned to that install).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../../seed.sh"
sya_seed_agents "$HOME" "$here/../../sya-bin"
sya_wrapper "$HOME" "$here/../../sya-bin" "$PWD/seeyourai"
