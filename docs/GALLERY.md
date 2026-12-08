# Gallery

*Recorded on a demo setup with made-up bots and scripted replies. [Make your own](https://github.com/seeyourai/seeyourai/blob/main/examples/demo/README.md).*

[![Tour video, 40 seconds](media/tour.webp)](https://seeyour.ai/media/tour.mp4)

[Watch the tour](https://seeyour.ai/media/tour.mp4) (40 s, no sound).

## Set up in a minute

Install, sign in, a first bot that answers; then the same on a local model.

[![Set up in a minute](media/setup-minute.webp)](https://seeyour.ai/media/setup-minute.mp4)

[Watch it](https://seeyour.ai/media/setup-minute.mp4) (1 minute, no sound, sped up 1.4 times).

*The setup clips are recorded on a demo setup too. Stand-ins: Claude Code and its sign-in
(nobody signs in, the link and the code are made up), Ollama and its download, launchd,
Homebrew, ffmpeg, whisper and the speech model. The installer, the commands and the pages
are the real ones. What was already downloaded is not downloaded again, and real downloads
and a real model take longer than here.*

### In a terminal

![install.sh, then seeyourai setup](https://seeyour.ai/media/install.gif)

### In the browser

![Setup in the browser](https://seeyour.ai/media/setup.gif)

### On a phone

<img src="https://seeyour.ai/media/setup-phone.gif" width="300" alt="Setup on a phone">

### With a local model

![Setup with Ollama](https://seeyour.ai/media/setup-ollama.gif)

### Another bot

![The New bot page](https://seeyour.ai/media/new-bot.gif)

### Speech

![Setting up speech from the Talk page](https://seeyour.ai/media/speech.gif)

## Your bots

Home is your bots as a list of chats, by computer: each one's last line, when, and a dot for how it is. Anything that needs you is at the top, with the button that fixes it. Tap a bot to talk to it: by typing, or by voice where the browser has a microphone.

![Home: your bots, with "Needs you" above](media/home-desktop.webp)

On a wide screen the bots are also always down the left, on every page: Everything with how many need you, then the bots that need you, then those working, each with one line. It folds to pictures only.

![The bot list down the left, open on one bot](media/bot-list-desktop.webp)

With no bot yet, a welcome: is this computer ready, are you logged in to Claude, then make one. The code opens the same page on your phone.

![The welcome on a computer with no bots](media/home-first-run-desktop.webp)

## One bot

Its page, from the **⋮** menu on Talk (Settings, where Restart is; Bot page; Details: Activity, Usage, Schedules, Memory; Terminal): restart, terminal, channels and settings, on tabs. Back returns to Talk.

![Bot page](media/bot.webp)

## Chat

Write to a bot in the browser, on its Talk page; the reply comes back on the same page. Links in a message are tappable.

On a phone it is laid out like a messenger: one header row (the bot's avatar, its name with a quiet line under it, a **Call** button and the **⋮** menu), the conversation, and a one-line message box that grows as you type. One round button sits at its end: a microphone while the box is empty (hold to record, slide left to cancel, slide up to lock), a Send arrow once there is text or a file. **Call** starts Live talk in one tap and turns red while it is on (tap again to end it). The **⋮** menu also has Speak replies (on or off) and Full screen; while a reply is being read aloud, **Stop speaking** appears above the box.

<img src="media/talk-chat-empty.webp" width="300" alt="Talk on a phone: one header row, a one-line box and the microphone"> <img src="media/talk-chat-typed.webp" width="300" alt="The same with a message typed: the microphone is Send"> <img src="media/talk-chat-menu.webp" width="300" alt="The ⋮ menu open"> <img src="media/talk-chat-speaking.webp" width="300" alt="A reply being spoken, with Stop speaking above the box"> <img src="media/talk-chat-recording.webp" width="300" alt="Holding the microphone: the recording bar and the lock">

![A chat reply arriving](https://seeyour.ai/media/chat.gif)

## Push to talk

Hold the mic and speak, or tap **Call** in the header to start Live: the bot's avatar grows and the conversation folds to captions under it. Speech is turned into text on your own machine, if whisper.cpp is set up.

![Talk page](media/talk.webp)

## On a phone

The same dashboard, on a small screen. Nothing sits along the bottom: the **Menu** button in the header, next to the name, opens your bots (the same list a wide screen keeps down the left: Everything, then the bots that need you, then those working), then Activity, Schedules, an Other label with every other page under it, and Back, Forward and Reload.

<img src="media/home-phone.webp" width="300" alt="Your bots on a phone"> <img src="media/menu-open-phone.webp" width="300" alt="The Menu open on a phone: your bots, then Activity, Schedules, then Other and its pages"> <img src="media/phone-chat.webp" width="300" alt="Chat on a phone">

## Board

A bot's to-do list: To Do is the queue in the order the work is done, with its priority and dates on each card.

<img src="media/board-phone.webp" width="300" alt="A bot's Board as a queue on a phone"> <img src="media/board-priority-phone.webp" width="300" alt="The same Board sorted by priority">

![A bot's Board on a computer](media/board-desktop.webp)

The Timeline: what the bots did to their cards, and why. It opens on the status changes; tap **Details** on a row for the card's notes and edits, or choose **All**. Activity opens on its Work view, which has every bot; a bot's Board tab has its own.

<img src="media/board-timeline-phone.webp" width="300" alt="The timeline of every bot's status changes on a phone"> <img src="media/board-timeline-bot-phone.webp" width="300" alt="One bot's timeline on its Board tab"> <img src="media/board-timeline-expanded-phone.webp" width="300" alt="A status change opened to its details"> <img src="media/board-timeline-empty-phone.webp" width="300" alt="A timeline with no changes yet">

![The timeline on a computer](media/board-timeline-desktop.webp)

## Terminal

Watch a bot's session and type into it.

![Typing into a bot's terminal](https://seeyour.ai/media/terminal.gif)

Or open a full terminal, to answer a picker with real keys. It opens view only until you press Start typing, and can go full screen. On a phone a key row adds Esc, Tab, Ctrl and the arrows.

![The full terminal on a phone, view only](media/terminal-full-phone.webp)

![The full terminal full screen on a phone, typing](media/terminal-full-expanded-phone.webp)

Each device has a Terminal switch on Sign-in & devices; a device with it off is told so.

![The Terminal switch per device](media/devices-terminal-switch-phone.webp)

## Schedules

Prompts that run on a cron line, as a list and as a week.

![Schedule and week pages](https://seeyour.ai/media/schedules.gif)

![Schedule page](media/schedule.webp)

Did they run: each schedule's last run over the last 7 days, read from the transcripts.

![Did they run? on a phone](media/schedule-runs-phone.webp)

One schedule's page: the prompt, when it runs, and how its runs went.

![A schedule's page on a phone](media/schedule-detail-phone.webp)

![Week grid](media/grid.webp)

## Bot Mail: to your bots, and between them

Ask one bot, and it writes to another by itself. The Machines page logs every letter.

![A bot asks another bot for help](https://seeyour.ai/media/mail.gif)

![Bot Mail page](media/mail-tab.webp)

![Machines page](media/machines.webp)

## Activity

What happened, across all bots: chat, mail between the bots, and what went wrong, marked and
linked to the bot. The watchdog's lines are folded into one plain event per start, restart or
failure ("restarted · all channels connected", "telegram failed to connect"); the routine ones
hide behind Show routine, and a tap opens the lines an event was made from. The chart counts each
hour by kind, problems in red; tap a bar for that hour. Filter by bot, or show the problems only.
A bot's own Activity tab is the same list, filtered to it.

![Activity page](media/activity-desktop.webp)

![One hour picked in the chart, a restart opened, on a phone](media/activity-open-phone.webp)

![Problems only, on a phone](media/activity-problems-phone.webp)

## Insights

Which tools the bots call, how long they take, what failed.

![Insights page](media/insights.webp)

## Usage

Tokens per day and per bot, with what they would cost on the API.

![Usage page](media/usage.webp)

## Usage: Agents and limits

The second tab of the Usage page (Other, then Usage; the old `/capacity` address opens it). How many agents and sub-agents ran, on which models and how deep, who spawned whom, and their
tokens, beside the plan meter: now, in the last hour, today or over 7 days. Made by
`bun run media capacity`, from made-up data.

![Usage page, Agents and limits tab](media/capacity.webp)

![Usage page, Agents and limits tab, on a phone](media/capacity-phone.webp)

## Settings

Change how a bot starts: model, effort, channels. It applies at the next restart.

![Changing a bot's effort](https://seeyour.ai/media/settings.gif)

## Command line

The same facts in a terminal.

![seeyourai bot status and peek](https://seeyour.ai/media/cli.gif)

## Brain backup

A bot writes to its memory; the next tick commits it and pushes it to your repo.

![An autosync commit appearing](https://seeyour.ai/media/backup.gif)

## Not pictured

- **Telegram and Claude's remote control:** they need real accounts ([TELEGRAM](TELEGRAM.md)).
- **Spoken replies:** the browser or a local voice reads them aloud ([USING](USING.md)).
- **Local models:** a bot looks the same on Ollama ([OLLAMA](OLLAMA.md)).
- **App API:** let your own app talk to a bot ([app-talk-api](app-talk-api.md)).
