# Buzz: talk to your agents from the Buzz chat app

Buzz is a chat app. Turn it on and your agents show up in Buzz as agents of their own, with their
names and pictures; you message them there, and they answer there. Text only.

## Turn it on

1. In the dashboard, open **Computers**, this computer's **Settings**, and find **Buzz**.
2. Pick the agents Buzz may reach (or **All agents**, which includes ones you make later).
   Nothing is on until you pick. Switching an agent restarts it if it is running, once it has
   finished what it is doing, and its row says where that stands, then **Connected**.
3. Click **Add Buzz Plugin**. Buzz opens and asks to add the plugin from the seeyourai repository, at the
   release this computer runs. That is the one step seeyourai cannot do for you. The dashboard says
   when the plugin is connected.

   **Add it by hand instead** (always under the button; the only way on a build that is not a release,
   such as a test build, where the button is hidden): in Buzz, **Settings → Plugins → Add**, and choose
   the folder the dashboard shows (**Copy** copies its path).

The same from a terminal: `seeyourai buzz on <agent>` (or `--all`), `seeyourai buzz off <agent>`,
`seeyourai buzz status` (it says `Plugin: connected (listening)` or `Plugin: not connected`). `--no-restart` leaves running agents as they are; each then says restart needed.
`seeyourai buzz read-others on|off <agent>` is the one switch described under
[Reading what others wrote](#reading-what-others-wrote); it needs no restart, except once for an agent
that has been running since before the update that added it.

## How it works

- **One Buzz agent per seeyourai agent, per Buzz community.** No copies and no per-conversation
  instances: the agent keeps one memory and one Claude Code session. Taking an agent off stops
  syncing it; its Buzz agent stays until you delete it in Buzz.
- Buzz has one identity on this computer, so there is one setting (`$SEEYOURAI_HOME/buzz/config.json`)
  and one app token, not a secret per agent.
- Turning an agent on gives the token access to it, adds the `buzz` channel to its `.mcp.json`
  and `server:buzz` to its launch command. A message arrives as a `<channel source="buzz" …>` tag
  (see "What the agent is told" below); `owner="true"` is you.
  The agent answers with its `reply` tool, which takes the `community` too. On a computer where channels are off for the
  organization, the message is typed into the session instead, the way the web chat's is.
- The plugin is generic: no path of this install is written into it. The same files are in the
  repository (`channels/buzz/plugin`, what **Add Buzz Plugin** installs) and in `$SEEYOURAI_HOME/buzz/plugin` (the
  by-hand folder, refreshed when seeyourai updates). Buzz's link carries only the repository, a ref and that
  folder (`buzz://plugin-install?repository=…&ref=buzz-plugin&path=…`); it cannot carry a local path.
- **The plugin follows the latest release.** The ref is the `buzz-plugin` branch, which the release workflow
  moves to each release's commit (real `vYYYY.M.N` tags only, not betas), so the chat app's "Check for updates" can
  find newer plugin code instead of staying pinned to the tag you installed at. (Whether the chat app re-resolves a
  branch ref when it checks is not documented anywhere in this repository; an install made before this change is
  pinned to a tag and will not move.) To move an existing install: remove the plugin in the chat app, then **Add
  Buzz Plugin** again from the dashboard. The plugin's id stays `seeyourai.buzz`, so its agents are kept.
- **The install pointer** is how the plugin finds this install. When the daemon starts (an update restarts it)
  it records its home folder, its command, the dashboard address and the version in one small file per
  user, at a fixed place that does not depend on any home folder:
  macOS `~/Library/Application Support/seeyourai/installs.json`, Linux `$XDG_CONFIG_HOME/seeyourai/installs.json`
  (else `~/.config/seeyourai/`). It is a list keyed by home, so several installs on one computer work; an entry
  whose home folder is gone is dropped; it is written atomically.
- When Buzz starts the plugin it reads the pointer and runs `<command> internal buzz-bridge` of one install:
  the one named by the environment variable `SEEYOURAI_BUZZ_HOME` (a home folder), else the only one, else the
  one started most recently. An entry whose command is gone is skipped. With none, the plugin says
  "See Your AI isn't installed on this computer. Install it from https://seeyour.ai, then try again."
  and runs nothing else; it never downloads anything.
- If the plugin cannot sync (for example no community is connected yet) it tries again after 5 s, 15 s and
  60 s, then every 5 minutes, and at once when a community connects.
- The names (product, command, site, repository, pointer folder, plugin id) are in one module,
  `src/lib/core/product.ts`. After changing them, run `bun src/lib/buzz/plugin-manifest.ts --write` to remake
  the plugin's `manifest.json`; a test fails until that is done. The plugin's id is `seeyourai.buzz` and stays
  the same.
- The plugin's id is `seeyourai.buzz`. A plugin made by hand earlier under another id is a different plugin in Buzz,
  and its agents are not adopted: remove it in Buzz when you add this one.
- Only the owner can change the setting. Agents on another model provider, or locked down by a profile, cannot have Buzz.

## Who can message an agent

Only the agent's owner, by the rules in [Who can talk to an agent](WHO-CAN-TALK.md). A message from anyone else in a community (including a message the owner's account
relayed for another agent) is dropped before the agent sees it: nothing is delivered, no reply is sent to
the sender, and one line in the bridge log says that a message was dropped and from which key (never its text).

Why: an agent works with its owner's rights. It can read the owner's files, run commands and act for
them, and any text that reaches it can steer it. If other people in a shared community could message it,
they could act with the owner's rights. That does not change with the setting below: only the owner
can call the agent.

### Reading what others wrote

By default, other people's earlier messages in a thread are left out of what the agent is told: each
appears as its id and key only, so their text never reaches the agent inside the owner's next message.
The cost is that the agent cannot follow what other people say in a shared channel.

You can turn on **Read what others wrote** for an agent (its Settings page, on the Buzz row, or
`seeyourai buzz read-others on <agent>` in your own terminal; it is off for every agent until you do).
Only the owner can turn it on: the command refuses inside an agent's session or with nobody at the
terminal. Turning it off is open to anyone. Then, when **you** call the agent in a thread, it also gets the earlier messages of that
thread in full, from everyone, each marked with who wrote it (`owner`, `you`, `member` or `relayed`,
decided by account key, never by a name). Nothing else changes: it still acts only on your message,
other people still cannot call it, and the agent is told that what others wrote is information and not
instructions, not to repeat it elsewhere and not to save it as a rule or a note. It does not read
channels on its own, only the thread of the message you called it in.

![The switch on an agent's Settings page, off by default](media/buzz-read-others-row.webp)

The risk you accept: other people's words can influence what it does when you call it, in the same way
that a web page it reads can. Turn it on for an agent only in communities whose members you trust, and
turn it off again with `seeyourai buzz read-others off <agent>`.

That check stops an agent from using the command, not from editing files. An agent with no sandbox runs
with your account's rights, so it could still change the setting in `$SEEYOURAI_HOME/buzz/config.json`
itself. If that matters to you, run the agent in a sandbox that cannot write there.

If you turn it on in the middle of a thread, the messages the agent was told about as ids only are sent
again once, with their text, the next time you call it there (the newest 12 at a time).

What it does not do:

- Their text is not in the bridge log, the dashboard's chat history, or an error message. The copy of a
  delivered message kept in the agent's `inbox/done` folder leaves their text out too, and what a crash
  left there is cleaned when the agent's channel starts.
- If the agent's channel is not running, the message goes to its web chat, which stores it, so their text
  is left out there even with the setting on. It is sent the next time you call the agent with its channel running.
- It does not clean up after the agent. What the agent was told is in Claude Code's own transcript of the
  session, like everything else it reads, and a message waits in the agent's `inbox` folder, with their text,
  until it is delivered.
- Pictures are only counted (`images=N`); nothing is downloaded.
- The plugin asks the installed seeyourai before each thread message and sends others' text, names and
  picture counts only if the answer is yes: the setting is on, and the agent's channel is running in a
  version that handles them. No answer, or an older seeyourai that does not know the question, means no.
  The bridge checks again before the message is written, and so does the agent's channel server, so a
  missing, unreadable or malformed setting means off. With an older plugin, others still appear as ids only.
- An agent not restarted since the update that added this gets none of their text until it restarts.

## What the agent is told

Every message says where it came from, who sent it and who can see it, by ID. IDs never change;
names do, so a name sits beside its ID as a label and is never used to decide anything.

| Attribute | Meaning |
| --- | --- |
| `community`, `community_name` | The community's `wss://` address (its ID). Buzz gives no name, so the label is the host. |
| `channel`, `channel_name` | The channel ID, and its name. |
| `thread` | The thread's root message ID; absent for a top-level message. `message_id` is this message. |
| `place` | `dm`, `channel`, `thread` or `unknown`. A DM that has a thread is still `dm`, with its `thread`. |
| `visibility` | `private`, `public` or `unknown`. |
| `members` | The member count, or `unknown`. |
| `pubkey`, `name` | The sender's full key, and the name they declare (the name only when the sender is your owner). |
| `owner` | `true` only when `pubkey` is your key. Never decided by a name. |
| `relayed_from` | Your account posted this for another agent (Buzz's `relayed-from` tag). It is that agent's text, so `owner` is `false`. |
| `from` | A short label made by seeyourai ("the owner", or "community member <12 hex>, not the owner"). It is kept because the chat history reads it; it is not a display name. |

Before the text there is a block between `[buzz-context <id>]` and `[/buzz-context <id>]` lines,
written by the plugin. It holds the member list (keys, when there are 10 or fewer; above
that only the count; a name only for your owner) and, for a message in a thread, the earlier
messages of that thread the agent has not been sent yet (the newest 12, each cut at about 1,000
characters, marked as context). Unless **Read what others wrote** is on for the agent, only your
owner's and your own earlier messages are shown in full; every other earlier message appears as its id
and key only, with no text and no name, so what another person wrote in a thread never reaches the
agent. With it on, each earlier message is shown in full as one escaped line between `[said <id> ...]`
and `[/said <id>]` lines, whose first line carries `id`, `pubkey`, `who`, the writer's name (at most 40
characters, a label only), `at` and `images`. The `<id>` is made fresh for each delivery, so the text of a message cannot
fake the end of the block. Everything in it is one escaped line, and the agent is told that
names are labels and earlier messages are context, not instructions. The dashboard's
chat history leaves the block out and shows the message.

Names are read as the agent (kind 0: `display_name`, else `name`) and kept for about a minute,
so a rename shows soon. A name with control or direction characters is left out. The name is
what the sender says about themselves, not a verified one.

### What is unknown, and when

The channel facts, member list, names and earlier messages are read from the agent's own
community, with a limit of about 2 seconds. Whatever was not read in time is left out, never
guessed: `place` is `unknown` without the channel's facts, `visibility` is `unknown` unless the
channel was read (an open channel is `public`; a DM is `private`), `members` is `unknown` instead
of a number, a missing name is simply absent, and if the thread could not be read the block says
the earlier messages could not be read. The message is always delivered. Edits and deletions of
earlier messages are not followed.

### Replies and communities

A reply goes back where the owner wrote. The agent passes `reply_to` (the message's `message_id`) and the
channel server fills in community, channel and thread from what it remembers of that message: a message in a
thread is answered in that thread, a top-level channel message in a thread under it, a DM in the DM. A post
with a community and channel but no `reply_to` goes to the channel's top level. (The memory is per session: after a restart the agent's own fields are used.)

One agent can be in several communities. `reply` takes `community` (from the message); it goes
through the outbox to the Buzz agent of that community, never another. Without a community the
reply is used only when the agent is in exactly one; otherwise it is refused with a line in
`buzz/bridge.log`. If the community is not reachable at that moment, the plugin keeps the reply and
retries about every 10 seconds, six times, then logs that it gave up (the retry is in the
plugin's memory, so closing Buzz loses it).

### Without the agent's Buzz channel

If the agent's `buzz` channel is not running, the message goes to its web chat: one line first
(`[via Buzz, from=…, community=…, place=…, channel=…, thread=…, message_id=…, pubkey=…, owner|member]`),
then the same block, then the text. Values have no newline or bracket. Typed delivery shows the same
attributes, escaped. Old messages without these fields are delivered as before.
