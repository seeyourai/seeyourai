# The owner's view of the brain

The dashboard's server can show you, the owner, everything your agents know, and let you correct it. This page is about the
functions and routes behind that (`src/brain-api/owner/`); their screens are **Brain** in the dashboard's menu ([Using it](USING.md#brain)). An agent has its own six
[brain functions](BRAIN.md#the-brain-functions), which are something else and never show a private note.

## Who may

Only your own signed-in session at the Owner level, with sign-in required. A member, a device below Owner, another computer,
and any program on this computer (an agent, a job, a clone) are refused every one of them. A change must also come from one of
the dashboard's own pages. The Steward is listed only for whoever it answers.

**Notes marked `private`, and notes that are encrypted, are shown here and nowhere else.** `brain find`, `brain read`, the MCP
tools and the brain socket do not have these functions, and tests keep it so. An encrypted note this computer has not unlocked is
listed without its text.

## What it answers

All under `/api/brain-view/`. Answers are plain JSON records (`src/brain-api/owner/types.ts`) and never hold a file path.

| Route | Answers |
|---|---|
| `GET overview` | Per agent and in all: notes by type, rules, skills, new and changed this week, how many proposals wait for you, and what the health check says, in words |
| `GET map?agent=&limit=` | Notes as nodes, with the links between them. The topic is the index a note is listed in (its file, label or heading), else the note's type |
| `GET search?words=&agent=&type=&since=&until=&limit=&cursor=` | The ranking of `brain find`, over every agent. Each result says which words matched in the title, the line or the text, with a short piece of it |
| `GET note?agent=&id=` | The text, who wrote it, when it was made and changed, and the links in and out |
| `GET history?agent=&id=&limit=&cursor=` | Its last changes from git, with the lines before and after. A brain that is not in git has none, and the answer says so |
| `GET proposals?agent=&pick=` | Held notes and proposed rules and skills, in one list, each with the chat it came from, the notes it links to, and what a yes saves beside its text (`saves`: its one-line summary, kind, list, private or not). With `pick` (a proposal's id) that is not in the list, also `picked`: accepted, declined, withdrawn (with when), out of date, not waiting, or unknown. `can_ask`, `asked` and `revised` are for [Ask for changes](BRAIN.md#ask-for-changes) |
| `POST answer` `{agent, id, yes, version, reason, text}` | Yes or no to one of them, through the same code as the Learning page. `text` is your own wording with a yes, when `can_change` says it may have one. What you typed between the `---` lines at the top is kept (summary, type, list, `private: true`), or the answer says which line would not be |
| `POST ask` `{agent, id, version, words}` | Sends your words about a waiting proposal to the agent's chat, as your message. The proposal stays as it is |
| `POST edit` `{agent, id, text, version}` | Saves a new text |
| `POST outdated` `{agent, id, outdated, version}` | Marks a note outdated, or current again |
| `POST forget` `{agent, id, version}` | Takes a note away from the agent. Nothing is deleted |
| `POST undo` `{agent, undo}` | Takes one of the last three back, or a yes to a new note or rule. A no cannot be taken back |

`version` is the one the note or proposal was read with. If it changed since, the answer is a `409` and nothing is written.

For text held because it came from outside, what is shown is the held file itself, which is what a yes saves. The version covers that
file, and it is checked again at the moment of saving.

## What a change does

- **Outdated** writes `outdated: <date>` in the note's front matter. Every search, the agent's own too, then puts it last.
- **Forget** moves the note to the agent's data folder and takes its own line out of the memory indexes. The commit only removes
  it. A forgotten note is kept there until you take the change back.
- Taking back a yes to a new note does the same as Forget, so it has an undo of its own. A rule's line goes from the instructions file.
- No copy of a note is ever written in the brain under another name, not even for a moment. Whether git leaves a note out, or
  encrypts it, goes by its exact path, and a copy would be under no such rule.
- Each change is one commit of its own in the brain's git. With no git, or with `GIT_SYNC=off`, it is on disk only.
- Undo works without git: the last 200 changes of each agent, and every forgotten note, are kept in its data folder. It never writes over a later
  change. The agent can write in that folder, so what is kept there is checked first: an undo that names another file, or goes
  through a link, is refused.
- The agent is told that the note changed, the same way as after an accepted proposal. For a private note, nobody is told.
- A new text that looks like it holds a token or a password is refused.

## Limits

At most 6,000 notes of one agent and 256 KB of one note are read; the map shows 1,500 notes unless asked for more (up to 6,000).
Whatever is not shown is counted in `left_out`. Links to files and folders are not followed. Notes in `shared/memory` are not
included. What a search and the map need of each note is kept in memory, never its text (about 6 KB a note), and read again when
its file changes. After 10 minutes with no question all of it is let go, and the next one reads the notes again.
