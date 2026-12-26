# The code in layers

The code under `src/` is modules, a few shared folders, and the files that put them together. Two tests keep the
shape: `tests/layers.test.ts` (what may load what) and `tests/cli-load.test.ts` (how much a command loads).

## Core, the brain and the link

- `src/lib/core`: small helpers (paths, git, processes, locks, `.env` files, front matter) and a few shared
  shapes and names. It imports only `src/lib/core`.
- `src/brain`: what an agent knows (memory, notes, skills, instructions) and how that stays good. It imports only
  `src/brain` and `src/lib/core`.
- `src/link`: how another tool or computer reads or carries a brain. It imports only `src/link`, `src/brain`
  and `src/lib/core`.

Every import counts here: plain, `import type`, `export ... from`, `require` and `import()` with a written path.
When one of them needs something from the rest (a notice to the owner, this computer's name), the caller passes
it in. For example, `brain/sync.ts` takes a `SyncNotice`.

## Modules

A module is a folder in `src/` with a front door, `index.ts`. Other code uses a module only through its doors:

- `index.ts`: for everyone. A comment on top says what the module is and shows a few lines of use.
- `app.ts`: its routes, commands and checks. Only the files that put the program together use it (`src/cli`,
  `src/commands`, `src/migrations`, and the files listed as its `wiring`).
- Other doors, listed as `doors`: a small part that many need, so they do not load the whole module.
  `view.ts` is pure (no files, no `node:` imports) and is the only door the dashboard page may use.
- `fake.ts`: the same thing in memory, for tests.

Everything else in the folder is private. `src/lib/system` (this computer, tmux), `src/lib/claude` (Claude Code's
files) and `src/lib/bot` (agent helpers) are shared folders, not modules.

## Parts load in layers

A part is one door with the files of its module that only it reaches. A file outside a module is a part of its
own. An import counts when it is still there when the program runs (an `import type` is not). No two parts load
each other, and inside a module no two files load each other, except the few the test lists with their reason.
`tests/layers.test.ts` shows each circle it finds, one import per step.

So a door can be light. `agents` uses `host/view.ts` (words only), while `host/index.ts` uses `agents`.

When the test finds a circle, change one import in it:

1. An import that only needs a type becomes `import type`.
2. A small shared thing moves down: to `src/lib/core`, or to the module that is used.
3. The caller passes in a function or a value. For example, the session passes a Grok runner its trust answer.
4. A module gets one more light door, for the small part others need.
5. A rare and heavy thing is loaded with `await import()` inside the function that needs it.

## The modules

What each module's doors load now, besides `src/lib/core`. A name alone is its `index.ts`; a name in brackets is
another door.

| Module | What it is | Its doors use |
|---|---|---|
| `access` | Who may do what: who is calling, the people and devices that sign in, this computer's proof. | agents (names, view), chat (view), workers (enrolled) |
| `agent-settings` | One agent's settings: its permissions, who pays, its program and model, its launch flags. | agents, ai-setup (index, view), channels (command, index), chat, harness (index, view, which), host, lib/bot, lib/claude |
| `agents` | What an agent is: its declaration, its folders, its launch context, and the list of all of them. | agent-settings (defaults, launch), board, brain, brain-care (inbox), channels (command), harness (index, which), history, host (index, view), lib/system, reminders (view), schedules (names), service, session (view) |
| `ai-setup` | The AI programs on a computer: which are installed, who is signed in, whether they still answer. | agent-settings (launch), agents, channels, commands (ask-daemon), harness (index, view), lib/system, plan |
| `api-keys` | The owner's API keys for jobs: their order, what is used of each, and one handed to one run of a job. | access (index), ai-setup (view), commands (route-kit), harness (index) |
| `backup` | One archive of an install, checked and restored. | core only |
| `board` | The task board: cards, what changed on them, what they cost. | brain, lib/bot, lib/claude, plan (cost) |
| `brain-care` | What keeps a brain good while the agent works: dreaming, taught rules, the memory inbox. | agent-settings (launch), agents, brain, commands (route-kit) |
| `browser` | The browser an agent and its owner share on the canvas. | core only |
| `buzz` | Talking to agents from the owner's chat app. | access, agents (index, view), channels (command, index), the Buzz server's `channels/buzz/buzz.ts`, harness (which), screen (look) |
| `calendar` | When something runs. | core only |
| `canvas` | What an agent shows beside the chat, and the taps that come back. | core only |
| `channels` | How messages reach an agent: the servers its program starts with, and their flags. | lib/claude, lib/system, mail (mailbox), owner, session |
| `chat` | An agent's conversations with its owner on the web. | access (view), agents (view), history, journal, lib/claude, screen (session-notes, turn), telegram |
| `clock` | Once a minute, for every agent, what the other modules want done. | core only |
| `computers` | The owner's other computers, seen from this one. | access, agents (view), lib/claude, mail (address) |
| `exposure` | One read-only report of what each agent can reach. | access, agent-settings (launch), agents, backup, harness (which), host, lib/system |
| `harness` | The AI program an agent runs: Claude Code, the Agent SDK, Codex, Grok Build, Antigravity or Pi. | agent-settings (launch), brain, channels (command, index, launch), the channel servers' `channels/agent-inbox.ts`, cli (home), commands (bot-folder), lib/bot, lib/system, screen (index, session-notes, turn), session |
| `history` | An agent's conversations kept in its folder, read back as one timeline. | lib/claude |
| `host` | The Steward: the built-in agent that looks after its computer. | access (index, view), agent-settings (defaults, launch), agents (index, names, view), brain, chat (index, view), lib/bot, lib/system |
| `insights` | What this computer is and how full it is. | core only |
| `instances` | Copies of an agent that work on one thing beside it. | workers (index, view) |
| `journal` | Notes a small model writes after a call or a chat. | brain, chat (index, view), lib/claude, lib/system |
| `mail` | Letters between agents, and notes from the harness to an agent. | access, agents (index, names), commands (discover), lib/system, service |
| `new-agent` | Making an agent. | agent-settings, agents (index, view), ai-setup (index, view), board, brain, buzz, channels, commands (bot-folder), harness (index, which), host (folder, index), lib/bot, lib/system, screen (session-notes), session (control) |
| `notifications` | The owner's phone and browsers: web push and its settings. | access, permissions |
| `owner` | Telling the owner something. | access, agents |
| `permissions` | Permission questions, and the owner's answers. | agents, channels (command), chat, harness (which), screen (look) |
| `pictures` | How an agent looks. | core only |
| `plan` | The AI plans: what is left, what was used. | ai-setup (view), harness, lib/claude |
| `portal` | A page elsewhere that shows this computer is alive. | core only |
| `reminders` | Which saved notes fit a message, picked by a small model. | access, brain, harness (index, which), lib/claude |
| `schedules` | An agent's schedules: what is due, and what came of each run. | agent-settings (defaults), agents, brain-care (inbox), calendar, chat, harness, lib/claude, screen (session-notes) |
| `screen` | The tmux pane an agent runs in: typing into it, its start questions, stopping a turn. | agents (view), chat, harness (index, which), lib/system |
| `service` | How the dashboard starts and keeps running, and the minute tick. | access, lib/system |
| `session` | An agent's tmux session: kept up, put to sleep, restarted. | agent-settings (launch), agents, ai-setup (auth-state, view), channels (command, index), commands (ask-daemon), harness (index, which), lib/bot, lib/system, mail, schedules, screen (index, look, session-notes, turn), service, update |
| `skills` | The skill folders an agent loads. | agents, brain, harness (which) |
| `telegram` | The agent's own Telegram bot, as the rest of the program sees it. | chat (view), lib/claude |
| `update` | Which code runs, and moving onto new code. | agents, service (ask-daemon, index) |
| `voice` | Speech to text and text to speech. | agents (view), chat (view) |
| `workers` | Jobs, and the computers that run them. | access, agent-settings (launch), agents (view), ai-setup (index, validate, view), api-keys, board, brain, channels (command, index), chat (index, view), harness (index, which), lib/bot, lib/claude, lib/system, link, mail, plan (cost), update |

## Adding a module

1. Make `src/<name>/index.ts`. Its top comment says what the module is, with 4 to 6 lines of use. Keep it light:
   it never imports `app.ts`, routes or commands.
2. Put routes, `cmd…` commands and checks in `src/<name>/app.ts`.
3. Add the module to `MODULES` in `tests/layers.test.ts`: the files that may use its `app.ts` (`wiring`), and its
   other doors (`doors`).
4. Add `tests/<name>-door.test.ts`: what the door promises, on the real thing in a temp folder.
5. Run `bun run typecheck`, `bun test tests/layers.test.ts tests/cli-load.test.ts` and `bun src/cli.ts --version`.

## A test with a fake

A module whose callers take it as an argument has a `fake.ts`. The door test runs the same promises on the real
one and the fake, so code tested with the fake is tested against the real behaviour:

```ts
import { fakeMail } from '../src/mail/fake.ts'

test('a job writes to its agent and reads the answer', async () => {
  const mail = fakeMail(['helperbot'])
  const jobs = createJobMail({ home: '/nowhere', mail })
  await jobs.send({ agent: 'helperbot', jobId: 'j-1', subject: 'Done', body: 'It is built.' })
  expect(mail.written.map(l => l.to)).toEqual(['helperbot'])
})
```

## Adding an AI program

Each AI program is one folder in `src/harness` that implements `src/harness/adapter.ts`. No program uses the
folder of another; what two of them share is in `src/harness/shared`. Code outside `src/harness` asks the
agent's program a question and never checks which program it is. The steps are in
[the AI program interface](design/harness-interface.md).

## Where does a new file go?

1. A small helper, or a shape or name that more than one part needs: `src/lib/core/`.
2. About what an agent knows (memory, notes, skills, instructions): `src/brain/`.
3. About another tool or computer reading or carrying a brain: `src/link/`.
4. Anything else: in the module it works with, private unless a door gives it.
