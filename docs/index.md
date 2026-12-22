# See Your AI

Run your own AI agents that stay up on your own computer. Each agent is a coding agent (**Claude Code** today) in a
folder with a mission, a memory it writes itself, and prompts that run on a schedule.
Keep that folder in your own private git repo and it is backed up as it changes.
Reach your agents from a terminal, a web dashboard or a chat app.

On the command line it is `seeyourai`. The code is on
[GitHub](https://github.com/seeyourai/seeyourai), and its
[README](https://github.com/seeyourai/seeyourai#readme) is the short version.

**New here?** [Start here](START.md): who it is for, what you need, what it costs, and
the words these docs use. Then [what you could do with it](USE-CASES.md): three
everyday examples, with the steps.

**An agent acts as you.** By default it runs in Claude Code's auto mode: routine work goes
ahead, a check stops what looks risky, and the agent asks you in chat. The dashboard is as
powerful as a shell. Read [Security](SECURITY.md) first.

<video class="film" src="https://seeyour.ai/media/film.mp4" poster="media/film-poster.jpg" controls playsinline preload="none" width="1920" height="1080"></video>

*A 40-second film, with music: [landscape](https://seeyour.ai/media/film.mp4) or [vertical](https://seeyour.ai/media/film-vertical.mp4). Recorded on a demo setup with made-up agents and scripted replies. [Silent screen tour](https://seeyour.ai/media/tour.mp4).*

## Get started

- [New here? Start here](START.md): who it is for, what you need, a glossary
- [What you could do with it](USE-CASES.md): a morning briefing, an agent you talk to from your phone, two agents that work together
- [Install, update, uninstall](INSTALL.md): details, git sync, services, update, uninstall
- [Linux](LINUX.md): running seeyourai on Linux
- [Gallery](GALLERY.md): a picture of each thing it does

## Using it

- [Using seeyourai](USING.md): settings, several agents, the Talk tab
- [Schedules](SCHEDULES.md): prompts that run on a cron line
- [Your brain: what goes where](BRAIN.md): every folder and file in a brain, who writes it, what is committed
- [The owner's view of the brain](BRAIN-VIEW.md): what the dashboard's server can show you of every agent's memory, and change
- [Sync](SYNC.md): the brain is a git repo, committed and pushed as it changes
- [Dreaming](DREAMING.md): the nightly pass that tidies each agent's memory
- [Prior art](PRIOR-ART.md): the conventions we adopt from OpenClaw and Hermes Agent, and where we differ
- [The Steward](STEWARD.md): the built-in agent that looks after its computer, and changes settings when you say yes
- [Agent browser](BROWSER.md): watch what an agent's browser is doing, live in the dashboard

## Agent tools

- [Ollama](OLLAMA.md): run an agent on a local model instead of your Claude plan (experimental)
- [Codex, Grok Build and Antigravity](AGENT-TOOLS.md): run an agent on another company's coding CLI instead of Claude Code (experimental)

## Workers and jobs

- [How work flows](HOW-WORK-FLOWS.md): one primary for your agents, workers for the heavy work, jobs and clones, in pictures
- [Workers](WORKERS.md): another of your computers runs one-off jobs for this one (experimental)
- [Instances you can talk to](WORKERS-INSTANCES.md): a second running copy of an agent, on this computer or a worker
- [The agent package](WORKERS-AGENT-PACKAGE.md): what an agent sends with a job
- [Work the queue](WORKERS-QUEUE.md): leave ready cards to be worked overnight
- [Look at what a job built](WORKERS-CHECK.md): a job opens its pages in a real browser, with nothing to set up

## Channels

- [Telegram](TELEGRAM.md): setting up an agent on Telegram, and the platform's gotchas
- [Agent Mail](MAIL.md): write to any agent, and agents write to each other
- [Buzz](BUZZ.md): talk to your agents from the Buzz chat app

## Talk & apps

- [App talk API](app-talk-api.md): let your own app talk to an agent
- [Talk SDK](talk-sdk.md): hold to talk, live talk and typing from an app, and the Android call bridge
- [Talk journal](talk-journal.md): short notes of finished web chats, for agents that clear their context
- [Canvas](CANVAS.md): a pane beside the chat that the agent fills, and whose taps come back to it

## Security & privacy

- [Security](SECURITY.md): what an agent and the dashboard can do, and how to tighten it
- [Who can talk to an agent](WHO-CAN-TALK.md): who can message an agent on each channel, and People: someone who talks with only some agents
- [Privacy](PRIVACY.md): keeping your brain private
- [Device approval](device-approval.md): ask the owner for access instead of typing the password

## Reference

- [How the code fits together](ARCHITECTURE.md): the sections of the code, how a message and a job travel, and their sizes
- [The code in layers](LAYERS.md): the modules, their doors, and which may use which
- [Channel status](status-api.md): is each channel actually connected right now
- [links.json](LINKS.md): what an agent is serving
- [Registry check-in](registry-checkin.md): the optional, outbound-only summary sent to a registry (off by default)
- [Portal check-in](portal-checkin.md): pair this computer with a portal; signed, outbound-only check-ins with agent counts
- [Every agent setting](https://github.com/seeyourai/seeyourai/blob/main/examples/config/bot.env.example) (`examples/config/bot.env.example`)
