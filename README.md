# See Your AI

Run your own AI bots that stay up on your own computer. Each bot is a coding agent (**Claude Code** today) in a
folder with a mission, a memory it writes itself, and prompts that run on a schedule.
Keep that folder in your own private git repo and it is backed up as it changes.
Reach your bots from a terminal, a web dashboard or a chat app.

Why not just run Claude Code? seeyourai keeps many sessions alive at once and restarts
one that ends. It types each scheduled prompt into the live session, so the bot keeps its
context and tools. It commits each bot's memory to git, and shows every bot on one
dashboard. The bots are stock Claude Code; these docs call the program that runs them
"the harness".

On the command line it is `seeyourai`.
Site: [seeyour.ai](https://seeyour.ai).
Docs: https://docs.seeyour.ai

[![A 40-second film](docs/media/film-poster.jpg)](https://seeyour.ai/media/film.mp4)

*[Film](https://seeyour.ai/media/film.mp4) (40 s, with music; also [vertical](https://seeyour.ai/media/film-vertical.mp4)). Recorded on a demo setup with made-up bots and scripted replies. [Silent screen tour](https://seeyour.ai/media/tour.mp4).*

## What it looks like

On a phone, the way most people use it. Made-up bots and replies.

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/media/home-phone.webp" width="170" alt="Home on a phone: your bots as a list, what needs you at the top"><br><sub>Your bots, and what needs you</sub></td>
    <td align="center" valign="top"><img src="docs/media/phone-chat.webp" width="170" alt="A chat with a bot on a phone"><br><sub>Chat with a bot</sub></td>
    <td align="center" valign="top"><img src="docs/media/talk-live-phone.webp" width="170" alt="A call with a bot on a phone, the bot listening"><br><sub>Talk to it, hands free</sub></td>
    <td align="center" valign="top"><img src="docs/media/canvas-view-phone.webp" width="170" alt="A bot shows its board in a sheet above the chat on a phone"><br><sub>A bot shows you a page while you talk</sub></td>
    <td align="center" valign="top"><img src="docs/media/board-phone.webp" width="170" alt="A bot's board on a phone: its tasks in the order of the work"><br><sub>What it is working on, in order</sub></td>
  </tr>
</table>

[More pictures, for a computer too](docs/GALLERY.md).

## What you can do

- **Dashboard:** every bot on one page, from a computer or a phone
- **Talk:** type or speak to a bot in the browser, on one page, or write on Telegram
- **Voice:** hold a button and talk; speech is turned into text on your machine
  (`seeyourai speech setup`, or the button in Talk, installs what that needs: about 500 MB)
- **Terminal:** watch a bot work and type into its session
- **Schedules:** prompts that run on a cron line, with the week in view
- **Bot Mail:** write to any bot, and bots write to each other; you can read it all
- **Usage:** tokens, tool calls and what they would cost on the API
- **Brain backup:** memory is committed and pushed to your own git repo
- **Local models:** run a bot on Ollama instead of your Claude plan, experimental ([docs](docs/OLLAMA.md))
- **App API:** let your own app talk to a bot ([docs](docs/app-talk-api.md))

![A chat reply arriving](https://seeyour.ai/media/chat.gif)

**[See the gallery](docs/GALLERY.md)** for a picture of each.

## Before you start

- **A bot acts as you.** By default it runs in Claude Code's auto mode: routine work goes
  ahead, a check stops what looks risky and the bot asks you in chat or on Telegram.
  Turning the check off is a separate choice per bot. Either way it has your account's rights.
- **The dashboard is as powerful as a shell,** and it listens on every network
  interface. This machine and any Tailscale address get in without a password; others
  are refused, or get a sign-in page if you set one. You can have every device enter a
  PIN ([SECURITY](docs/SECURITY.md#sign-in)). Never forward port 4300.
- It uses your own Claude account, so a bot spends your plan when it works.

Read [docs/SECURITY.md](docs/SECURITY.md) first. Also good to know:

- **You need a Claude plan or an API account.** Bots draw on its limits;
  `seeyourai limits` shows how much of the plan is left. Or run a bot on
  [Ollama](docs/OLLAMA.md): install and start Ollama first, setup does not.
- **From a phone:** reach the dashboard over [Tailscale](https://tailscale.com). The
  microphone needs HTTPS: `seeyourai tls setup`.
- **Backup** commits as you: set `git config --global user.name` and `user.email`.
- **Bots stop when the machine restarts,** unless you tick **Start at login** (New bot,
  under Advanced).

## Install

One line. It downloads the latest release (macOS on Apple silicon, Linux on x86-64)
and checks it against the release's checksums:

```bash
curl -fsSL https://github.com/seeyourai/seeyourai/releases/latest/download/install.sh | bash
```

The dashboard comes with it, now and after a restart, and so does a timer that runs
schedules and backup every minute. To leave one out, end the line with
`| bash -s -- --no-daemon` (or `--no-tick`).

Then open the dashboard and follow its setup. You need macOS or [Linux](docs/LINUX.md),
[tmux](https://github.com/tmux/tmux), git and [Claude Code](https://claude.com/claude-code);
the installer says what is missing and how to get it. Windows is not supported. Open a
new terminal for the `seeyourai` command.

![Installing and setting up in a terminal](https://seeyour.ai/media/install.gif)

*Recorded on a demo setup: a stand-in for Claude, scripted replies.* [The rest of setup, in a minute](docs/GALLERY.md#set-up-in-a-minute).

### Update

```bash
seeyourai update                      # the latest release
seeyourai update --version v2026.12.5 # or one release
```

Or **Update** on the dashboard's Machines page. Your bots, their brains and your
settings stay as they are. [More](docs/INSTALL.md#update).

### From source (advanced)

To read or change the code, install from a checkout instead. This also needs
[Bun](https://bun.sh), and the checkout is the program, so keep it:

```bash
git clone https://github.com/seeyourai/seeyourai
cd seeyourai
./install.sh --with-daemon --with-tick
```

Already running it on this machine? `--with-daemon` restarts its dashboard. From a second
checkout it would move that dashboard, and the bots, to the second one: the installer
refuses, unless you add `--switch`. Other ways to install: [INSTALL](docs/INSTALL.md).

## First bot

Open <http://localhost:4300> on the same machine and press **Set up this machine**:

1. **How should your bots think?** Log in with Claude, or try a small model on
   [Ollama](docs/OLLAMA.md) (free, no account, experimental).
2. The sign-in (a link, and the code it gives you), or the model (downloaded for you).
3. Your first bot: a name and what it is for.
4. Say hello, on the same page; **Go on talking** takes you to **Talk**. If Claude Code
   asks something first, like its warning about running without permission prompts, its
   words are shown and your tap answers it.

![Setup in the browser, to a first answer](https://seeyour.ai/media/setup.gif)

*Recorded on a demo setup, like the one above.*

Leave and come back any time: it goes on from what is done. Later bots: **New bot**.
The same from a terminal:

```bash
seeyourai setup          # the same steps
seeyourai bot new mybot  # another bot: asks the rest, starts it, waits until it can be reached
seeyourai doctor         # is this machine ready? a fix for each thing that is not
```

(`seeyourai daemon status` says whether the dashboard is running; without the service,
`setup`, `new` and `run` start it.) `seeyourai bot attach mybot` opens a bot's terminal;
**Ctrl-b then d** leaves it running.

**Bot Mail** is how you write to a bot, and how bots write to each other: a bot reads it as
information, not as orders. To ask a bot for something, use **Talk**.

With an API key instead of a subscription, turn Remote Control off (New bot, under
Advanced), or add `--no-remote-control`.

## The brain: your own repo

A bot's folder is its brain: mission, memory and schedules, all plain files. Make it a
git repository of your own and seeyourai backs it up: every minute something changed,
it commits and pushes. Clone it on another machine and the bot picks up what it knew
(run it on one machine at a time).

```bash
seeyourai bot add mybot --repo git@github.com:you/mybot-brain.git
seeyourai install-cron       # backup and schedules, once per machine (the one-line install did it)
```

Use a **private** repository; a bot writes down what it learns about you. Read
[PRIVACY](docs/PRIVACY.md) and [SYNC](docs/SYNC.md) first.

## Everyday commands

```bash
seeyourai bot status mybot   # is it up?
seeyourai chat mybot "hi"    # say something, wait for the answer
seeyourai bot peek mybot     # a snapshot of its terminal, and any prompt it is stuck on
seeyourai bot restart mybot
seeyourai schedules          # what runs, and when
seeyourai update             # update seeyourai (or Update on the dashboard's Machines page)
seeyourai --help             # the first commands; "--help all" for every one, "seeyourai bot new --help" for one
```

A schedule is a Markdown file in the bot's `schedules/` folder, with a `cron:` line on
top ([SCHEDULES](docs/SCHEDULES.md)).

## Docs

- New here? [START](docs/START.md): who it is for, what you need, what it costs, the words these docs use
- [USE-CASES](docs/USE-CASES.md): three everyday examples, with the steps
- [INSTALL](docs/INSTALL.md): details, git sync, services, update, uninstall
- [SECURITY](docs/SECURITY.md): what a bot and the dashboard can do, and how to tighten it
- [USING](docs/USING.md): settings, several bots, the Talk tab
- [SCHEDULES](docs/SCHEDULES.md), [SYNC](docs/SYNC.md), [PRIVACY](docs/PRIVACY.md), [TELEGRAM](docs/TELEGRAM.md), [MAIL](docs/MAIL.md), [LINUX](docs/LINUX.md)
- Building on it: [app-talk-api](docs/app-talk-api.md), [live-talk](docs/live-talk.md), [talk-journal](docs/talk-journal.md), [status-api](docs/status-api.md), [LINKS](docs/LINKS.md), [device-approval](docs/device-approval.md)
- Every bot setting: [examples/config/bot.env.example](examples/config/bot.env.example)

Early: releases are `vYYYY.M.N` tags ([releases](https://github.com/seeyourai/seeyourai/releases)), and settings can still change between them. To work on seeyourai itself see
[AGENTS.md](AGENTS.md); run its tests outside tmux
(`env -u TMUX -u TMUX_PANE bun test`) if bots are running.

[Apache License 2.0](LICENSE)
