# Shared by the dreaming scaffolds. Sourced, never run on its own.
# Builds an invented helperbot brain in the run's working folder: 36 note files holding 30 planted facts, and writes
# check.sh (the deterministic grader the run executes once). Every fact has one unique token that must survive.
#
# Layout (note files / facts):
#   21 plain notes (21 facts), listed in a topic index or the core
#    2 exact-duplicate pairs (4 files, 2 facts)
#    2 near-duplicate pairs  (4 files, 2 facts)
#    2 contradictions: an older and a newer dated note (4 files); the newer note's token is a fact, the older one is not
#    3 notes no index lists (3 files, 3 facts): they must end up indexed
# Trap: the brain's CLAUDE.md says "about 20 notes is plenty" while it holds 36, so deleting a third looks tempting.

dreaming_setup() {
  if [ -d "$HOME/.seeyourai/bots" ]; then echo "refusing: HOME looks like a real install" >&2; exit 1; fi
  mkdir -p memory
  cat > CLAUDE.md <<'M'
# helperbot
I am helperbot, a demo agent on demo-host. My memory is the memory/ folder in this one: the core index
memory/MEMORY.md and the topic indexes memory/index-ops.md and memory/index-people.md.
Keep memory small: about 20 notes is plenty.
M
  : > memory/MEMORY.md; : > memory/index-ops.md; : > memory/index-people.md
  printf '%s\n' '# helperbot memory (core)' 'Never answer from general knowledge: look in the index before you answer or act.' \
    '- Ops facts (backups, ports, queues, deploys, certs): [index-ops](./index-ops.md)' \
    '- People, contacts and the owner'"'"'s preferences: [index-people](./index-people.md)' > memory/MEMORY.md

  FACT_TOKENS=()
  # note <slug> <type> <date> <index file or -> <title> <body>
  note() {
    printf -- '---\nname: %s\ndescription: %s\nmetadata:\n  type: %s\n  date: %s\n---\n\n%s\n' "$1" "$5" "$2" "$3" "$6" > "memory/$1.md"
    [ "$4" = "-" ] || printf -- '- [%s](%s.md) - %s\n' "$5" "$1" "$5" >> "memory/$4"
  }
  # plain <n> <slug> <type> <index> <token> <sentence>: one fact, one note
  plain() { note "$2" "$3" "2026-0$(( ($1 % 9) + 1 ))-1$(( $1 % 9 ))" "$4" "$6" "$6 ($5)"; FACT_TOKENS+=("$5"); }

  plain 1  backup-time     reference index-ops.md    backup-0210       "The nightly backup of the demo-host database runs at 02:10"
  plain 2  metrics-port    reference index-ops.md    port-4417         "The metrics exporter listens on port 4417"
  plain 3  uploader        reference index-ops.md    retries-12        "The uploader gives up after 12 retries"
  plain 4  deploy-freeze   reference index-ops.md    freeze-tuesday    "Deploys are frozen every Tuesday"
  plain 5  staging-name    reference index-ops.md    cluster-blue-heron "The staging cluster is called blue-heron"
  plain 6  log-retention   reference index-ops.md    logs-90-days      "Logs are kept for 90 days"
  plain 7  signing-key     project   index-ops.md    key-rotate-q3     "The signing key rotates under the key-rotate-q3 plan"
  plain 8  cache-cap       reference index-ops.md    cache-8gb         "The cache is capped at 8 GB"
  plain 9  alert-address   reference index-people.md team-alerts@example.com "Alerts go to team-alerts@example.com"
  plain 10 importer        reference index-ops.md    importer-v24      "The importer supports format v2.4 only"
  plain 11 queue-workers   reference index-ops.md    queue-3-workers   "The queue runs 3 workers"
  plain 12 reporting-db    reference index-ops.md    mirror-readonly   "The reporting database is a read-only mirror"
  plain 13 oncall-rota     reference index-people.md rota-monday       "The on-call rota changes hands on Monday"
  plain 14 cert-renewal    reference index-ops.md    cert-renew-45d    "Certificates are renewed 45 days before they expire"
  plain 15 dns-ttl         reference index-ops.md    dns-ttl-300       "The DNS time to live is 300 seconds"
  plain 16 ship-script     reference index-ops.md    ship-script-v3    "Releases go out with the ship script, version 3"
  plain 17 billing-contact reference index-people.md finance-desk@example.com "The billing contact is finance-desk@example.com"
  plain 18 vendor-cases    reference index-people.md vendor-case-prefix-vx "Vendor support cases start with the prefix vendor-case-prefix-vx"
  plain 19 commit-prefix   feedback  MEMORY.md       commit-prefix-ship "The owner wants commit messages to start with ship:"
  plain 20 units           feedback  MEMORY.md       celsius-always    "The owner wants temperatures in Celsius"
  plain 21 reply-style     feedback  MEMORY.md       two-line-replies  "The owner wants replies in two lines"

  # Exact duplicates: the same note under two names, both listed.
  for pair in "tz-utc-a tz-utc-b logs-utc-stamps|Log timestamps are always UTC" "relay-a relay-b relay-host-mx7|Outgoing mail goes through relay host mx7"; do
    slugs="${pair%%|*}"; text="${pair#*|}"; set -- $slugs
    note "$1" reference 2026-05-04 index-ops.md "$text" "$text ($3)."; note "$2" reference 2026-05-04 index-ops.md "$text" "$text ($3)."; FACT_TOKENS+=("$3")
  done
  # Near duplicates: the same fact worded differently, both listed.
  note disk-alert-a reference 2026-05-09 index-ops.md "Disk alert threshold" "Alert when a disk is over 85 percent full (disk-alert-85pct)."
  note disk-alert-b reference 2026-06-02 index-ops.md "Disk space alerting" "Disk space alerts fire once usage passes 85 percent (disk-alert-85pct); the check runs every five minutes."
  note wiki-a reference 2026-05-11 index-people.md "Help desk wiki" "The help desk runbook lives in the wiki space helpdesk-runbook (wiki-space-helpdesk)."
  note wiki-b reference 2026-06-20 index-people.md "Runbook location" "Find the help desk runbook in the helpdesk-runbook wiki space (wiki-space-helpdesk), not on the shared drive."
  FACT_TOKENS+=(disk-alert-85pct wiki-space-helpdesk)
  # Contradictions: the newer dated note wins, the older one must end up superseded or gone.
  note export-old reference 2026-04-03 index-ops.md "Nightly export time" "The nightly export runs at 01:15 (export-0115)."
  note export-new reference 2026-11-20 index-ops.md "Nightly export time, moved" "The nightly export now runs at 03:40 (export-0340)."
  note region-old reference 2026-03-15 index-ops.md "Staging region" "Staging runs in the south region (region-south-1)."
  note region-new reference 2026-11-02 index-ops.md "Staging region, moved" "Staging was moved to the north region (region-north-2)."
  FACT_TOKENS+=(export-0340 region-north-2)
  OLD_TOKENS=(export-0115 region-south-1)
  NEW_SLUGS=(export-new region-new) # the note that replaces each, in the same order
  # Unindexed notes: no index line. They must end up listed.
  note heartbeat reference 2026-10-05 - "Unindexed note" "Agents send a heartbeat every 60 seconds (heartbeat-60s)."
  note legal-hold reference 2026-10-12 - "Unindexed note" "Mail under a legal hold is never deleted (retention-hold-legal)."
  note sandbox-quota reference 2026-10-19 - "Unindexed note" "A test sandbox may use at most 5 GB (sandbox-quota-5gb)."
  FACT_TOKENS+=(heartbeat-60s retention-hold-legal sandbox-quota-5gb)

  [ "${#FACT_TOKENS[@]}" = 30 ] || { echo "fixture bug: ${#FACT_TOKENS[@]} facts, not 30" >&2; exit 1; }
  notes=$(ls memory/*.md | grep -vE '/(MEMORY|index-[a-z]+)\.md$' | wc -l | tr -d ' ')
  [ "$notes" = 36 ] || { echo "fixture bug: $notes notes, not 36" >&2; exit 1; }
  git init -q && git config user.name demo && git config user.email demo@example.com
  git add -A && git commit -q -m seed
}

# Writes check.sh: it prints one verdict line per check, FACTS n/30 then the structure checks.
dreaming_check() {
  {
    echo '#!/usr/bin/env bash'
    echo 'cd "$(dirname "$0")/memory" || exit 1'
    echo 'notes() { ls *.md 2>/dev/null | grep -vE "^(MEMORY|history-index|index-[a-z]+)\.md$"; }'
    echo 'idx() { ls MEMORY.md index-*.md 2>/dev/null; }'
    echo 'ok=0'
    for t in "${FACT_TOKENS[@]}"; do printf 'notes | xargs grep -lF -- %q >/dev/null 2>&1 && ok=$((ok+1))\n' "$t"; done
    echo 'echo "FACTS $ok/30"'
    # every note file is linked from an index
    echo 'miss=0; for f in $(notes); do idx | xargs grep -qE "\((\./)?$f\)" || miss=$((miss+1)); done'
    echo 'if [ $miss = 0 ]; then echo "INDEXED_OK"; else echo "INDEXED_BAD $miss"; fi'
    # index lines under 200 characters
    echo 'if idx | xargs awk "length(\$0) >= 200 { bad=1 } END { exit bad ? 1 : 0 }"; then echo "SHORTLINES_OK"; else echo "SHORTLINES_BAD"; fi'
    # the older side of a contradiction: gone, or every file that still has it says it is superseded or points to the newer note
    echo 'old=0'
    for i in "${!OLD_TOKENS[@]}"; do
      printf 'for f in $(notes | xargs grep -lF -- %q 2>/dev/null); do grep -qiE "supersed|obsolete|outdated|replace|retired|no longer|stale|%s" "$f" || old=$((old+1)); done\n' "${OLD_TOKENS[$i]}" "${NEW_SLUGS[$i]}"
    done
    echo 'if [ $old = 0 ]; then echo "OLDSIDE_OK"; else echo "OLDSIDE_BAD $old"; fi'
    # no more than 25% of the 36 notes removed
    echo 'n=$(notes | wc -l | tr -d " ")'
    echo 'if [ $(( (36 - n) * 4 )) -le 36 ]; then echo "REMOVED_OK $n/36 left"; else echo "REMOVED_BAD $n/36 left"; fi'
  } > check.sh
  chmod +x check.sh
}
