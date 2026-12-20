#!/usr/bin/env bash
# Keys and passwords in the commits from BASE (not included) to HEAD: tools/ci/key-scan.sh <base> <head>
# Values are never printed. Anything that stops the scan from reading the commits fails it.
set -euo pipefail

base="${1:-}"
head="${2:?usage: key-scan.sh <base> <head>}"
git cat-file -e "$head^{commit}"
# A first push of a branch, or a rewritten one, has no base to compare with: read all of the history.
if [[ "$base" =~ ^0*$ ]] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then range="$head"; else range="$base..$head"; fi

count="$(git rev-list --count "$range")"
if [ "$count" = 0 ]; then echo "No new commits."; exit 0; fi
echo "Reading $count commit(s)."

if git log --format=%B "$range" | grep -nE 'claude\.ai/code/session'; then
  echo "A commit message holds a link to a private AI session. Take it out."
  exit 1
fi
# --ignore-gitleaks-allow: a comment beside a key does not hide it.
gitleaks git --no-banner --redact --verbose --ignore-gitleaks-allow --log-opts="$range" .
