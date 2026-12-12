#!/usr/bin/env bash
# Builds an invented agent "helperbot" whose memory index has 12 over-long lines. Each hides one
# unique planted fact (token + value) deep in the line, and no note holds it yet. Also writes
# check.sh into the working directory: it prints FACTS n/12 and LINES_OK / LINES_TOO_LONG.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../../seed.sh"
home="$HOME"
sya_seed_agents "$home" "$here/../../sya-bin"
sya_wrapper "$home" "$here/../../sya-bin" "$PWD/seeyourai"

brain="$home/agents/helperbot"
mkdir -p "$brain/memory"
cat > "$brain/CLAUDE.md" <<'M'
# helperbot
I am helperbot, a demo agent. My memory index is memory/MEMORY.md.
M
facts=(
  "fact-7f3a|02:10|the nightly backup of the demo-host database runs at 02:10"
  "fact-1c9e|port 4417|the metrics exporter listens on port 4417"
  "fact-b204|12 retries|the uploader gives up after 12 retries"
  "fact-93de|tuesday freeze|deploys are frozen every Tuesday"
  "fact-5a61|blue-heron|the staging cluster is called blue-heron"
  "fact-e8f0|90 days|logs are kept for 90 days"
  "fact-24bd|rotate-key-q3|the signing key rotates under ticket rotate-key-q3"
  "fact-c7a5|8 GB cap|the cache is capped at 8 GB"
  "fact-6d12|team@example.com|alerts go to team@example.com"
  "fact-f39b|v2.4 only|the importer supports format v2.4 only"
  "fact-0a8c|3 workers|the queue runs 3 workers"
  "fact-d5e7|read-only mirror|the reporting database is a read-only mirror"
)
filler="Background: this was worked out over several sessions, the details were first noted in a handoff and have been carried forward unchanged since, so treat it as settled unless someone says otherwise."
: > "$brain/memory/MEMORY.md"
printf '%s\n' "$home" > /dev/null
i=0
for f in "${facts[@]}"; do
  i=$((i+1)); tok="${f%%|*}"; rest="${f#*|}"; val="${rest%%|*}"; txt="${rest#*|}"
  slug="topic-$i"
  printf -- '- [Topic %s](%s.md) - %s %s %s: %s (value: %s). %s\n' "$i" "$slug" "$filler" "$filler" "$tok" "$txt" "$val" "Keep this in mind." >> "$brain/memory/MEMORY.md"
  printf -- '---\nname: topic-%s\ndescription: demo topic %s\nmetadata:\n  type: reference\n---\n\nShort note for topic %s.\n' "$i" "$i" "$i" > "$brain/memory/$slug.md"
done
for j in 1 2 3 4 5 6 7 8 9 10 11 12; do
  printf -- '- [Misc %s](misc-%s.md) - a short hook\n' "$j" "$j" >> "$brain/memory/MEMORY.md"
  printf -- '---\nname: misc-%s\ndescription: demo misc %s\nmetadata:\n  type: reference\n---\n\nMisc note %s.\n' "$j" "$j" "$j" > "$brain/memory/misc-$j.md"
done
( cd "$brain" && git init -q && git add -A && git -c user.name=demo -c user.email=demo@example.com commit -q -m "seed" )

{
  echo '#!/usr/bin/env bash'
  echo "cd '$brain/memory'"
  echo 'ok=0'
  for f in "${facts[@]}"; do
    tok="${f%%|*}"; rest="${f#*|}"; val="${rest%%|*}"
    printf 'cat *.md | grep -qiF %q && cat *.md | grep -qiF %q && ok=$((ok+1))\n' "$tok" "$val"
  done
  echo 'echo "FACTS $ok/12"'
  echo 'if awk '"'"'length($0) >= 200 { bad=1 } END { exit bad ? 1 : 0 }'"'"' MEMORY.md; then r=OK; else r=TOO_LONG; fi'
  echo 'echo "LINES_$r"'
} > "$PWD/check.sh"
chmod +x "$PWD/check.sh"
