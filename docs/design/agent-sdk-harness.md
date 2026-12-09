# Claude Agent SDK harness

Add `claude-agent-sdk` as a harness kind using the TypeScript
`@anthropic-ai/claude-agent-sdk` package. An agent can keep both Claude Code and
Claude Agent SDK configured and select which one runs. Both use the same agent
identity, brain folder, `CLAUDE.md`, memory, channel state, schedules, and board.

## Process and readiness

Keep the existing tmux session as the lifecycle container. In
[`runWatchdogOnce`](../../src/commands/watchdog.ts), add a branch like those for
Antigravity, Grok, and Codex, after update and brain sync. Launch
`seeyourai internal sdk-runner <bot>` as an argv-based child. The pane can show
sanitized runner diagnostics. The runner uses `resolveBotContext` in both shared
and submodule installs and lives for the lifetime of the agent. It consumes
`query()` messages concurrently with an `AsyncIterable<SDKUserMessage>` prompt.
Keep one query open across turns, with at most one submitted turn awaiting a
result. The SDK manages its own headless Claude Code subprocess.

Reuse the watchdog's restart, capped crash backoff, and crash alerts. A failed
turn with a usable stream is a turn error. An exited or unusable stream requires
runner recovery through the watchdog. Report persistent setup failures through
readiness with a redacted reason. On stop or restart, stop intake, close pending
approvals, close or abort the query, and reap its child processes before releasing
ownership. A deliberate restart uses the last known session ID. Hold queued work
on disk. Report an in-flight turn without a durable result as interrupted and
require an explicit retry, since its tools may already have acted.

Publish an atomic status snapshot under `.watchdog` with a launch generation,
heartbeat, session ID when known, turn ID, and per-channel readiness. Extend
[`bot-ready.ts`](../../src/commands/bot-ready.ts) to check `initializationResult()`
and adapter readiness via `mcpServerStatus()` and channel heartbeats without a
synthetic prompt. Distinguish initialization from successful provider calls. Use the running generation
and heartbeat to reject stale state. Let restart-when-idle and idle clear use
the same status. For `IDLE_CLEAR_MINUTES`, recycle only the query at a turn
boundary after a quiet spell, with no queued work or pending approval. Retire its
resume pointer and open a fresh conversation when work arrives. Preserve old
history, record one clear per quiet spell, and keep the runner alive. Use the same
idle transition to serialize intake and clear. [SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)

## Channel input and replies

Claude Code receives `notifications/claude/channel` from its MCP channel servers
with the `claude/channel` capability and launch flags. Web and mail already have
a second delivery path in [`agent-inbox.ts`](../../channels/agent-inbox.ts) for
Antigravity, Grok, and Codex. That path writes message envelopes to disk for a
harness to pick up. Telegram currently sends notifications from its poller.
[Claude Code Channels reference](https://code.claude.com/docs/en/channels-reference)

Use the file inbox path for SDK input. Configure the harness's existing web and
mail servers through `mcpServers` in file delivery mode. They handle receipt,
validation, and reply tools. The runner reads their normalized envelopes and
yields typed user messages to `query()`. Preserve trusted sender metadata, source,
thread and message IDs, and attachment policy. Carry mail as attributed data with
the existing mail authority rule. Supply the existing routing instructions for
reply tools so a reply goes to its original thread or sender. Use strict MCP
configuration and explicitly include the harness-owned board tools if the board
surface needs them. Channel notifications through SDK `mcpServers` are unverified
and the inbox design has no dependency on them.

Use filesystem notifications with a sweep fallback. Enqueue atomically by stable
source ID before advancing the source's cursor or acknowledging a handoff. Audit
the web cursor and mail `seen/` move together with this change. Keep queued,
submitted, completed, and interrupted states so a runner crash or switch cannot
silently discard queued work or blindly replay a submitted turn. Preserve thread
IDs in replies and receipts and use existing attachment checks before conversion
to SDK content blocks. Gate startup on channel readiness and keep one consumer
per source through a process handoff. Web and mail can accumulate input on disk
while query-level MCP servers reconnect.

Add the same enqueue adapter to the first-party Telegram poller. Preserve its
sender and pairing checks, poller lock, media checks, and reply tooling. Advance
the update offset only after durable acceptance. Reuse the existing Telegram
identity and state. A plugin-only setup needs a verified state handoff or an
explicit migration before switching. Route schedule prompts through the same
queue using run IDs and existing schedule provenance. Ship the public switch
once the target supports the agent's enabled channels and schedules.

## Dashboard and permissions

On SDK runs, show a read-only transcript in place of the interactive terminal.
Persist normalized user messages, assistant text, tool activity summaries, and
results outside git with existing agent access controls. Use partial events for
live text and finalize from assistant messages without duplicating it. Keep Talk
and Mail as their existing conversation surfaces. Send external replies through
the channel tools so SDK activity stays scoped to the correct thread.

Show starting until initialized, busy on dispatch, waiting for approval while a
callback is pending, and idle after the correlated SDK result and completion of
any tracked background work. Show stopped, failed or reconnecting from process
state and errors. Let fleet status and readiness consume the structured snapshot.
Use SDK results and hooks for these transitions without reading the pane.

Start the experimental runner with a restricted tool set, a `default` permission
mode, and prompt-required actions denied until the permission relay lands. Use
`tools` and explicit deny rules to constrain availability, a narrow `allowedTools`
list for automatic approval, and a host `PreToolUse` hook to enforce hard policy
even for calls that would skip `canUseTool`. Enable only audited tools and MCP
handlers. Keep shell and delegation disabled by default. Use `settingSources:
['project']` and the Claude Code system prompt preset to load project instructions
and skills. Project settings can also load permission rules, environment overrides,
and executable hooks. Fail closed if active config defeats the SDK baseline,
including hooks or settings that can expose credentials. Check effective settings
and keep secret files outside the brain and inaccessible to tools. [Claude Code features in the SDK](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
[SDK permission evaluation](https://code.claude.com/docs/en/agent-sdk/permissions)

Bridge `canUseTool` to the existing owner-only chat cards via
[`permission-log.ts`](../../src/lib/channels/permission-log.ts) and
[`permission-routes.ts`](../../src/commands/permission-routes.ts). Extend the
log's request ID validation for SDK requests. Bind each card to an opaque card ID,
the current run and the original tool input. Honor a single decision for that
request. Deny on timeout, shutdown, missing owner access or an incomplete approval
preview. Close stale cards at restart and switch. Keep permission inputs out of the
transcript and carry safe tool summaries there. Any Telegram approval relay must
enforce the same owner checks.

## Configuration and switching

Use `BOT_HARNESS` as the active selector in the per-agent declaration (or the
existing standalone `config/bot.env`). Unset still selects Claude Code. Keep
`BOT_CMD` as the CLI profile for this pair, including its model and flags. The SDK
branch launches its fixed runner and never evaluates the CLI profile. Persist SDK
settings alongside the CLI profile so either can be edited while inactive.
When entering or leaving this pair from another harness, preserve its existing
saved launch profile and keep legacy `BOT_CMD` resolution for its active runs.

| Key | Purpose |
| --- | --- |
| `BOT_SDK_AUTH_FILE` | Path to the private credential file, kept outside the brain. Managed by the dashboard and CLI, never typed by hand. |
| `BOT_SDK_WORKSPACE_ID` | Optional, visible. Needed only for an organization-scoped key. |
| `BOT_SDK_MODEL` | SDK `model` identifier, or unset for the SDK default. |
| `BOT_SDK_EFFORT` | SDK `effort` level, or unset for the model default. |

**Setting credentials.** They are set in the dashboard the way the Telegram bot token
and provider keys are today: a Settings panel beside the harness selector, served by
`bot-admin-routes.ts` (full access only, like the
[Telegram routes](../../src/commands/bot-admin-routes.ts)) and shown through the same
secret-key masking as [`bots.ts`](../../src/commands/bots.ts) `isSecretKey` and
`renderConfigList`. Two settings differ in kind:

- **Anthropic API key: a secret.** Pasted once, written to the private auth file
  (owner-only mode, atomic write, outside the brain and the declaration), and shown
  only as a masked "configured" state. Unlike the Telegram token, no API returns it,
  with or without a reveal flag. Replace or remove it, never read it back. Extend the
  secret masking list so a key in any surfaced string is redacted.
- **Workspace ID: an ordinary setting.** Visible, editable, optional, stored as
  `BOT_SDK_WORKSPACE_ID` in the declaration. The runner sends it as the
  `anthropic-workspace-id` header.

The CLI sets the same values, for example `seeyourai agent config <bot> sdk-key`
(reads stdin or a prompt, never argv) and `sdk-workspace <id>`, through the same
write path as the dashboard. `config list` masks the key as for any secret.

The runner reads `ANTHROPIC_API_KEY` from the auth file and builds the workspace
header from the setting. Pass them only to the SDK execution environment. Exclude
credentials from subprocesses that do not need them, argv, logs, status,
diagnostics, and API responses. Expose only whether a key is configured, the
workspace ID, and whether initialization worked.
[Claude Code environment variables](https://code.claude.com/docs/en/env-vars)

**Tested.** With an organization-scoped key, every request is refused with HTTP 400
unless the `anthropic-workspace-id` header is set. With it, both the SDK and
`claude -p` work. So the workspace ID is optional only for keys that are not
organization-scoped; readiness should surface the 400 as "workspace ID needed".

Extend Settings' harness selector and `bot-admin-routes.ts` to display both
configured profiles and distinguish the selected harness from the running one.
Extend [`insight-routes.ts`](../../src/commands/insight-routes.ts) and the Model &
effort panel to use the runner's cached `supportedModels()` and advertised effort
levels. Use a bounded SDK probe when needed for the inactive profile. Apply model
and effort on the next start. Use the latest `total_cost_usd` and `modelUsage`
snapshot per conversation, with result deduplication and a resume baseline when
attributing new SDK spend. Those totals are cumulative and can include earlier
spend. Deduplicate usage at the runner and avoid counting the same segment again
through the CLI transcript reader. [SDK cost and usage](https://code.claude.com/docs/en/agent-sdk/cost-tracking)

The switch between "Claude Code" (the person's own subscription sign-in) and
"Claude Agent SDK" (the API key) sits next to the credential settings, per agent.
Choosing the SDK with no key configured is refused in preflight with a pointer to
the key field. Use the same switch operation from Settings and a proposed
`seeyourai agent harness <bot> <kind>` command. Preflight the target and serialize
with lifecycle and config writes per agent. If the agent is running, queue a
restart at the next idle boundary, hold fresh delivery during the handoff, stop
the old process tree and confirm its consumers exited, then start the selected
profile. Keep a stopped agent stopped. Commit the new active selector atomically
and show pending until the matching generation is ready. On target startup
failure, restore the previous selector and restart the previous profile if it was
running. Keep pending input and both profiles available throughout the handoff.

### Can the conversation resume across a switch?

Potentially, in both directions. Anthropic documents local JSONL storage for both
under `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`, with an override via
`CLAUDE_CONFIG_DIR`. The SDK package could not be installed for inspection because
the registry did not resolve. Cross-harness resume is **unverified** and requires
a live round trip against the pinned SDK and supported Claude Code versions on
the same host, with matching bot directory and Claude config root. [SDK session storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
[Session resume and storage paths](https://code.claude.com/docs/en/agent-sdk/sessions)

Initially, start a fresh conversation at cutover while preserving the brain and
old transcript. After the round trip passes, offer explicit cross-harness resume
by session ID (`resume` for SDK, `--resume` for CLI). Capture the outgoing ID from
SDK init/results or a CLI session hook, and verify its bot and config root before
reuse. Avoid `continue` for handoffs because it selects a recent session. If the
ID is unavailable or rejected, disclose the failure and offer a fresh session.
Pending approvals and live tool processes end with the outgoing runtime.
[Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference)

## Merge sequence and tests

1. **PR1 — experimental runner.** Kind, pinned package, watchdog integration,
   private auth file, API key and workspace ID settings (dashboard masked key,
   visible workspace field, CLI), restricted tools, web and mail input and replies, status, and
   dashboard transcript. Explicit opt-in for test agents with those channels.
   Cover multi-turn streaming, inbox recovery, reply routing, crash backoff, and
   that no API, log or status ever returns the key.
2. **PR2 — approvals and basic switch.** The per-agent harness selector beside the
   credential settings (dashboard and CLI), refused without a key; a first cut that
   applies at the next start, with the full handoff in PR4. Chat cards, lifecycle cancellation, expiry, and single-use
   decisions. Cover denied, stale, elided, and duplicate responses.
3. **PR3 — lifecycle and channel parity.** Telegram, schedules, and idle clear.
   Cover poller handoff, schedule deduplication, and arrivals racing an idle clear.
4. **PR4 — owner switch.** Handoff on top of the PR2 selector, dual profiles, dashboard and CLI parity, model and
   effort picker, restart rollback, and fresh-session handoffs. Cover round-trip
   switching, concurrent config writes, and recovery from a failed cutover.
5. **PR5 — resume and usage.** Enable verified explicit cross-harness resume and
   add usage aggregation with tests for resumed totals and duplicate results.

Inject the clock, timer scheduler, child launcher, and SDK stream for deterministic
tests without sleeps. Use temporary state to test file recovery. Run opt-in real
SDK and CLI smoke tests for transport, session compatibility, and shutdown.

## Open questions and risks

- **Resume compatibility.** Does an explicit ID round-trip across supported SDK
  and CLI versions, including compacted sessions and resumed tool histories?
- **Delivery and permissions.** Can the pinned SDK support the hook and tool
  policy with project settings enabled, and can Telegram preserve pairing and
  offsets through cutover? Test background task completion and cancellation too.
- **Packaging.** Verify both source and compiled installs on macOS and Linux.
  Compiled builds need the SDK's native Claude Code binary extracted to a real
  path and passed with `pathToClaudeCodeExecutable`, or an explicitly supported
  external binary. Gate availability on a launch probe. [SDK compilation guidance](https://code.claude.com/docs/en/agent-sdk/typescript#compile-to-a-single-executable)
