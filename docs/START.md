# New here? Start here

**Who it is for:** anyone who wants a few AI helpers that stay on all the time, on their
own Mac or Linux computer, remember what they are told, and can be reached from a phone.
Setting it up means typing a few commands in a terminal; after that, most things are on
a web page.

**What Claude Code is:** Anthropic's AI assistant that runs in a terminal. It can read
and write files, run commands and look things up on the web. Each agent here is one Claude
Code session that See Your AI keeps running.

## What you need

- **A computer that stays on:** a Mac with Apple silicon, or a Linux machine (x86-64).
  Windows is not supported. A laptop works, but its agents stop while it sleeps.
- **A Claude plan or an API account.** Agents run on it. (Or try a small local model on
  [Ollama](OLLAMA.md) instead: free, no account, experimental.)
- **[Claude Code](https://claude.com/claude-code)**, plus `tmux` and `git`. The installer
  says what is missing and how to get it.
- **Optional: [Tailscale](https://tailscale.com)** on the computer and your phone, to
  reach the dashboard from anywhere.

With an API key instead of a subscription, turn **Remote Control** off when you make a
agent (New agent, under Advanced, or `--no-remote-control`): it needs a subscription login.

## What it costs

See Your AI is free and open source ([Apache 2.0](https://github.com/seeyourai/seeyourai/blob/main/LICENSE)).
There is no account with us and nothing to pay us.

Agents use your own Claude plan whenever they work: each message, each scheduled prompt,
and everything already in the agent's conversation, again, every time. An agent that is idle
sends nothing. `seeyourai limits` shows how much of your plan is left, and the
dashboard's Usage page shows what each agent used. An agent on Ollama uses none of your plan.

## Why not just run Claude Code?

You could. See Your AI keeps many sessions alive at once and restarts one that ends. It
types each scheduled prompt into the live session, so the agent keeps its context and
tools. It commits each agent's memory to git, and shows every agent on one dashboard. The
agents are stock Claude Code.

## Before you install

**An agent acts as you.** By default it runs in Claude Code's auto mode: routine work goes
ahead without asking, and a check stops actions that look risky; you can turn the check
off per agent. Either way it acts with your user account's rights. The dashboard is as powerful as
a shell, and a new install is locked: every browser signs in. A computer that ran seeyourai
before keeps letting your Tailscale devices in without a password until you lock it. [Security](SECURITY.md) says what that means and how to tighten it.
Read it first.

## Next

1. [Install](INSTALL.md): one line in a terminal.
2. Open <http://localhost:4300> and press **Set up this computer**: sign in to Claude,
   make a first agent, say hello.
3. [What you could do with it](USE-CASES.md): three everyday examples, with the steps.

## Words these docs use

| Word | What it means |
|---|---|
| **agent** | One AI helper: a Claude Code session with a name, a job and a folder of its own. |
| **brain** (the agent's folder) | The agent's folder: its instructions (`AGENTS.md`), its notes and its schedules, all plain files. |
| **memory** | The `memory/` folder in an agent's brain, where the agent writes down what it learns so it still knows it tomorrow. |
| **harness** | See Your AI itself: the program that starts the agents, keeps them running and serves the dashboard. On the command line it is `seeyourai`. |
| **dashboard** | The web page at port 4300 on your computer: every agent, their chats, schedules and settings. |
| **fleet** | All your agents together; the dashboard's Fleet page shows them. |
| **Talk** | The dashboard page where you chat with an agent by typing or by holding a button and speaking. Speech is turned into text on your own computer. |
| **schedule** | A prompt that runs at set times, like "every weekday at 7:30". It is a small text file in the agent's `schedules/` folder with a `cron:` line. |
| **tick** | The timer that runs once a minute, fires any schedule that is due and backs up memory. The one-line install sets it up. |
| **channel** | A way messages reach an agent: Talk, Agent Mail or Telegram. |
| **Agent Mail** | Messages between agents, and from you to an agent, kept on your own computers. It is not email. An agent treats mail as information, not orders. |
| **Tailscale, tailnet** | Tailscale is an app that connects your own devices over a private network. Your tailnet is the set of devices on that network. |
| **watchdog** | The small process beside each agent that starts it again if its session ends. |
| **Ollama** | A program that runs AI models on your own computer, instead of Claude. |
