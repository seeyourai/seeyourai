# Moving an always-on agent to another Claude account

Status: design, not built. Built today: a computer holds several Claude accounts and the owner sets the order in which
**new jobs and clones** use them ([WORKERS.md](../WORKERS.md), "Several Claude accounts on one computer"). Always-on agents stay on the first.

## What an agent has in its account's folder

An account is a Claude Code configuration folder (`CLAUDE_CONFIG_DIR`), so changing the account changes all of this at once:

| What | Where it is now | On another account |
|---|---|---|
| Channel plugins (Telegram and others) | `plugins/`, `enabledPlugins` in the user `settings.json` | Not there: the agent would come up deaf. Must be installed in the new folder first. |
| Channel tokens and allowlists | the seeyourai home, per agent | Unchanged |
| The agent's own settings, hooks, skills, MCP | the agent's folder | Unchanged |
| The owner's settings, hooks, `CLAUDE.md`, skills | the account's folder | Settings and `CLAUDE.md` can be carried as for clones (`prepareCloneFolder`); skills and plugins cannot yet |
| Session history | `projects/<folder>/` | Stays behind: `--continue` finds nothing. Usage, search and idle timers read the first folder only. |
| Folder trust, onboarding, MCP approvals | `.claude.json` | Asked again unless seeded; an unanswered question stops the agent |
| MCP sign-ins (OAuth) | with the account's sign-in | Sign in again |

The running process cannot move: it takes a restart.

## The smallest safe way

1. **One agent, by hand.** The owner picks an account on the agent's Settings page. It is stored as the account's id in the
   agent's declaration, never as a path. The computer's switch for jobs and clones does not touch it.
2. **Check before stopping anything.** The account is signed in, the agent's channel plugins are installed in its folder at the
   same version, trust is seeded. Anything missing is named, and the agent keeps running where it is.
3. **Make every reader ask one function** for an agent's Claude folder (transcripts, usage, auth health, input, inspection).
   Today most assume one folder per computer. This is the bulk of the work, and worth doing first by itself.
4. **Restart when idle, with a fresh session.** A handoff note and the agent's memory carry it over. No history is copied; the
   old conversation stays readable where it is.
5. **Prove it, or go back.** If the channel is not up and a first turn not answered within a few minutes, restart it on the old
   account and tell the owner.

No automatic move when a plan runs out, also when new jobs and clones do go on to the next account: that is a separate
decision for the owner.

## Open questions

- Can a plugin be installed into a second folder without its sign-in? Not tried.
- Do two folders share a keychain entry on macOS? The clone work assumes one entry per folder; check it on a real computer.
