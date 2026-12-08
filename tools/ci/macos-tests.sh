#!/usr/bin/env bash
# The test files that exercise macOS-specific behaviour, one path per line (run from anywhere).
# The macOS CI job runs only these; the Linux job runs everything (.github/workflows/test.yml).
#
# A test file is macOS-specific when it mentions launchd/launchctl, a .plist, darwin, /Library/,
# `sips`, or process.platform (the platform branches the code takes on a Mac). New tests of that
# kind are picked up with no list to maintain. A file that only injects `platform: 'darwin'` into
# pure logic is picked up too: it also passes on Linux, so the cost is a little CI time, never a miss.
set -euo pipefail
cd "$(dirname "$0")/../.."
grep -rlE 'launchctl|launchd|\.plist|darwin|/Library/|\bsips\b|process\.platform' tests --include='*.test.ts' | LC_ALL=C sort
