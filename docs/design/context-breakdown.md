# Context breakdown per agent

Show what each agent sends to the model on every turn, split into parts with a token count each, so the owner can see what fills the prompt and trim waste.

## Where each number comes from

Prefer files already on disk. Transcripts are scanned incrementally (cached by `offset`/`mtime`/`size`, reading only appended bytes) in bounded memory.

1. **Session transcripts (`~/.claude/projects/<cwd-encoded>/*.jsonl`)**
   - Each assistant turn records `message.usage`: `input_tokens`, `cache_creation_input_tokens`, and `cache_read_input_tokens` (deduplicated by `message.id` in arrival order; sidechain lines and `isCompactSummary` turns excluded).
   - Total input tokens for a turn = `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`.
   - **Startup tokens (per session):** the total input tokens on the **first** non-compacted assistant turn of the latest lead session (`*.jsonl`).
   - **Sessions + sub-agents (24h):** unique lead `sessionId`s plus sub-agent `agentId`s (`subagents/*.jsonl`, where every line carries `isSidechain: true` and the parent's `sessionId`) whose first timestamp falls in `[now - 24h, now]`.
   - **Conversation history:** shown separately as `latestTurnInput - startupTokens` (clamped at `0`; after `/compact` or `/clear` a smaller latest turn clamps to `0`).

2. **Instruction files (`CLAUDE.md`, `AGENTS.md`, and `@imports`)**
   - Read the agent's root instruction file (`CLAUDE.md`, else `AGENTS.md`) and follow `@<path>` import lines or inline `@path` tokens outside code fences recursively (up to depth 5, cycle-safe, `realpath`-confined to the agent's folder, 512 KB cap per file).

3. **Memory indexes (`memory/MEMORY.md`)**
   - Read `memory/MEMORY.md` in the agent's folder (and Claude Code's project auto-memory `MEMORY.md` if present), capped at the first 200 lines / 25 KB to match Claude Code's loader.

4. **Tool definitions (per MCP server / channel)**
   - Enumerate declared servers from `.mcp.json` in the agent's folder and channels in `BOT_CMD` (`server:*`, `plugin:*`), using a 1,800-token baseline estimate per entry in PR1.

5. **System prompt & other**
   - When a lead transcript provides a measured startup total: `max(0, startupTokens - sum(instructionFiles + memoryIndexes + mcpServers))` (includes Claude Code's built-in system prompt, user-global instructions, and any unmeasured connectors).
   - When no transcript exists yet: a 3,500-token baseline alongside the measured files on disk.

## Token counting

- **Default (`chars / 4`):** `Math.ceil(text.length / 4)` for every file read from disk. Fast, offline, zero configuration.
- **Optional (`count_tokens`):** When an Anthropic API key is configured, an optional follow-up can call Anthropic's free `/v1/messages/count_tokens` endpoint for exact per-part counts. Never required.

## Exact vs. estimated

| Measure | Source | Accuracy |
| --- | --- | --- |
| Turn input total | Transcript `usage` (`input` + `cache_creation` + `cache_read`) | **Exact** |
| Startup tokens (turn 1) | First turn `usage` in latest lead transcript | **Exact** |
| Sessions + sub-agents (24h) | Unique `sessionId`s across lead + sub-agent `.jsonl` | **Exact** |
| Conversation history | `latestTurnInput - startupTokens` (clamped at 0) | **Exact** (between compactions) |
| Instruction files & `@imports` | Files on disk, `chars / 4` | **Estimated** (exact bytes, ~tokens) |
| Memory indexes | `MEMORY.md` on disk, `chars / 4` | **Estimated** (exact bytes, ~tokens) |
| Tool definitions (per MCP) | `.mcp.json` + `BOT_CMD` baseline (1,800 each) | **Estimated** |
| System prompt & other | `startupTokens - measuredParts` (or 3,500 baseline) | **Estimated** (derived remainder) |

## Harness scope (PR1)

- **PR1:** Claude Code agents only (`BOT_HARNESS` unset or `claude-code`).
- **Other harnesses** (`antigravity`, `grok`, `codex`, `ollama`): API returns `supported: false` and the UI shows `"not measured yet"`.
