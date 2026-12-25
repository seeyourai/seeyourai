// The text a cloud session is started with: the rules, the status script, and the brief. There is no agent package yet, so this is
// all the session knows. The exact final text is checked before it leaves: a secret, a home path or a private address stops the
// start, as does one of the owner's computer names in the task, and a text over the limit is refused, never cut. A message into
// the running session (send.ts) passes the same check.

import { brandName } from '../../lib/core/brand.ts'
import { sureSecrets, secretKinds } from '../../lib/core/mask-secrets.ts'
import { QUESTION_MAX_BYTES, statusBranch, workBranch } from './protocol.ts'

export const TEXT_MAX_CHARS = 65_536

/** `bash status.sh <state> <note> [question] [message]`, with report.md beside it. The first run is the claim. `message`: the number of the last message read, kept for the runs after it. */
export function statusScript(job: string, start: number): string {
  return `#!/bin/bash
# usage: status.sh working|asking|done|blocked "<one line note>" ["<question>"] [<number of the message you read>]
set -eu
JOB=${job}; START=${start}; BRANCH=${statusBranch(job, start)}; WORK=${workBranch(job, start)}
DIR="$HOME/.sya-$JOB-$START"; mkdir -p "$DIR"; : >> "$DIR/report.md"
case "\${4:-}" in ''|*[!0-9]*) ;; *) echo "$4" > "$DIR/read";; esac
READ=$(cat "$DIR/read" 2>/dev/null || echo 0)
SEQ=$(( $(cat "$DIR/seq" 2>/dev/null || echo 0) + 1 ))
WORKSHA=$(git ls-remote origin "refs/heads/$WORK" | cut -f1)
python3 - "$JOB" "$START" "$SEQ" "$1" "\${2:-}" "\${3:-}" "$WORKSHA" "$READ" > "$DIR/state.json" <<'PY'
import json, os, sys
job, start, seq, state, note, question, work, read = sys.argv[1:9]
out = {"v": 1, "job": job, "start": int(start), "seq": int(seq), "state": state, "note": note[:300],
  "question": {"id": "c1", "text": question} if question else None, "work": work or None, "read": int(read)}
me = os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID", "")
if me: out["session"] = me[:100]
print(json.dumps(out))
PY
S=$(git hash-object -w --no-filters "$DIR/state.json"); R=$(git hash-object -w --no-filters "$DIR/report.md")
TREE=$(printf '100644 blob %s\\treport.md\\n100644 blob %s\\tstate.json\\n' "$R" "$S" | git mktree)
PARENT=$(cat "$DIR/parent" 2>/dev/null || true)
NONCE=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \\n')
C=$(git -c user.name=seeyourai -c user.email=job@seeyourai.invalid commit-tree "$TREE" \${PARENT:+-p "$PARENT"} -m "status $SEQ $NONCE")
if ! git push --quiet origin "$C:refs/heads/$BRANCH"; then
  THERE=$(git ls-remote origin "refs/heads/$BRANCH" | cut -f1)
  if [ "$THERE" != "$C" ]; then
    if [ -z "$PARENT" ] && [ -n "$THERE" ]; then echo "CLAIM REFUSED: another session has this job. Stop now." >&2; exit 3; fi
    echo "status push failed: try again" >&2; exit 1
  fi
fi
echo "$C" > "$DIR/parent"; echo "$SEQ" > "$DIR/seq"
`
}

export function cloudText(o: { job: string; start: number; base: string; brief: string }): string {
  const { job, start, base } = o
  return `You are running job ${job} for a ${brandName()} agent. No person watches this session, so never use a tool that asks your user. Work only in this repository.

1. Save the script below as "$HOME/.sya-status.sh" (outside the checkout). Always run it from inside the repository.
2. FIRST, before anything else, claim the job: bash "$HOME/.sya-status.sh" working "claimed". If it says CLAIM REFUSED, stop at once: do nothing more.
3. git fetch origin && git checkout -B ${workBranch(job, start)} ${base}
   Stay on top of that commit: do not merge or rebase onto another branch, however far the default branch has moved.
4. Do the task. Commit your work on that branch and push it (git push origin ${workBranch(job, start)}) at least every 10 minutes while there are commits. Push to no other branch except the status branch, and never to the default branch.
5. Report with the script at each step, and before anything that takes over 5 minutes, at most once a minute. You must not stay quiet for more than 20 minutes while you work.
6. Commit messages carry no Co-Authored-By line, no session link and no "Generated with" line.
7. When the task is done: push your work, write your report to "$HOME/.sya-${job}-${start}/report.md" (under 60 KB, no secrets), then: bash "$HOME/.sya-status.sh" done "finished". Use "blocked" instead of "done" if you could not do it, and say why in the report.
8. If you need a choice, a fact or a preference: push your work, then: bash "$HOME/.sya-status.sh" asking "waiting" "<your question, under ${QUESTION_MAX_BYTES} bytes>" and END your turn. The answer comes as a message in this session.
9. The agent that sent you this job may write to you here. Its messages begin with "Message <number> for job ${job}": run the command the message gives first, then do what it says, within these rules.

--- status.sh ---
${statusScript(job, start)}--- end of status.sh ---

THE TASK
${o.brief}
`
}

const HOME_PATH = /(?:^|[^A-Za-z0-9_.$-])(?:(?:\/var)?\/(?:Users|home)\/|[A-Za-z]:\\+Users\\+)(?!<)([A-Za-z0-9._-]+)/g
/** User names that are anyone's: a path under one says nothing about the owner. */
const ANYONES = new Set(['runner', 'user', 'ubuntu', 'root', 'node', 'someone', 'you', 'me'])
// Tailscale's own range and names. Other private ranges are ordinary in code and say little.
const PRIVATE_ADDRESS = /\b(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net|fd7a:115c:a1e0)\b/i
const EMAIL = /([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g
/** An address that is nobody's: an example, a no-reply one, git's own login in a repo URL, or a picture's name (logo@2x.png). */
const nobodys = (user: string, host: string) => /^\d+x\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(host) || /(?:^|\.)(?:example\.(?:com|org|net)|invalid|test|users\.noreply\.github\.com)$/i.test(host) || /^(?:no-?reply|git)$/i.test(user)

/** Why this text may not be sent; null when it may. The words name what was found, never the value. */
export function textRefusal(text: string, o: { /** The task's own words: the rest is ours. */ brief: string; names: readonly string[]; token: string }): string | null {
  if (text.length > TEXT_MAX_CHARS) return `the task is too long for a cloud session (${text.length} characters with the rules, at most ${TEXT_MAX_CHARS}): shorten it`
  const kind = o.token && text.includes(o.token) ? 'the routine\'s token' : secretKinds(o.brief)[0] ?? sureSecrets(text)[0]?.kind
  if (kind) return `the task looks like it holds a secret (${kind}), so it was not sent`
  if ([...text.matchAll(HOME_PATH)].some(m => !ANYONES.has(m[1]!.replace(/\.+$/, '')))) return 'the task names a home folder path, which is not sent to a cloud session: write the path from the repo\'s root'
  const word = (n: string) => new RegExp(`(?:^|[^a-z0-9-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9-])`, 'i')
  if (PRIVATE_ADDRESS.test(text)) return 'the task names a private address (Tailscale), which is not sent to a cloud session: leave it out'
  // A short plain word as a computer's name ("mac", "linux", "studio") is mostly just the word.
  if (o.names.some(n => n.length >= 3 && (/[0-9-]/.test(n) || n.length >= 8) && word(n).test(o.brief))) return 'the task names one of your computers, which is not sent to a cloud session: leave it out'
  if ([...text.matchAll(EMAIL)].some(m => !nobodys(m[1]!, m[2]!))) return 'the task holds an email address, which is not sent to a cloud session: leave it out'
  return null
}

/** The longest message to a session, in characters. */
export const MESSAGE_MAX_CHARS = 8000

/** Why these words may not go into a session; null when they may. The same check as a task's. */
export function messageRefusal(words: string, o: { names: readonly string[]; token: string }): string | null {
  if (words.length > MESSAGE_MAX_CHARS) return `the message is too long for a cloud session (${words.length} characters, at most ${MESSAGE_MAX_CHARS}): shorten it`
  return textRefusal(words, { ...o, brief: words })?.replace(/^the task\b/, 'the message') ?? null
}

/** A message as the session gets it: which one it is, who it is from, and how to say that it was read. An older session's script takes the number and leaves it out. */
export function messageText(o: { job: string; n: number; words: string; /** It answers this question of the session's. */ question?: string }): string {
  return `Message ${o.n} for job ${o.job}, from the agent that sent you this job, or its owner.
First show that you read it: bash "$HOME/.sya-status.sh" working "read message ${o.n}" "" ${o.n}
Then ${o.question === undefined ? 'follow it and go on with the job' : 'go on with the job with this answer'}, by the rules you started with.${o.question === undefined ? ' If you wait for the answer to a question, this is not it: ask again after that.' : ''}
${o.question === undefined ? '' : `\nYou asked: ${JSON.stringify(o.question.length > 300 ? `${o.question.slice(0, 300)}…` : o.question)}\nThe answer:`}
${o.words}`
}

export const stopText = (job: string, start: number): string =>
  `Message for job ${job}, from the agent that sent you this job, or its owner: the job was stopped. Commit what you have, push it to ${workBranch(job, start)}, and end your turn. Do nothing more for this job.`
