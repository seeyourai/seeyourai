# What you could do with it

Three everyday examples of always-on agents with memory, on your own machines. Each one
starts after [install](INSTALL.md) and **Set up this computer** on the dashboard. The agent
names are examples; use your own.

An agent made with `seeyourai agent new` gets its folder in your brain (`~/.seeyourai/brain/agents/<its id>` unless you moved the brain; see [Your brain](BRAIN.md)), its instructions in
`AGENTS.md` (written from `--purpose`), and Talk and Agent Mail set up. **New agent** on the
dashboard does the same. These examples pass `--dir ~/agents/<name>` so the paths below are easy to type.

## 1. A morning briefing, on a schedule

**What it does:** every weekday at 7:30 an agent writes a short briefing (the forecast for
your town, and anything you asked it to remind you of) and posts it in Talk, where it
is waiting when you open the dashboard on your phone.

**Set it up:**

```bash
seeyourai agent new briefbot --yes --dir ~/agents/briefbot \
  --purpose 'Each morning, write me a short briefing: the forecast for my town and any reminders I have given you. Under ten lines. Keep my town and my reminders in memory/.'

mkdir -p ~/agents/briefbot/schedules
cat > ~/agents/briefbot/schedules/morning-briefing.md <<'EOF'
---
name: morning-briefing
cron: "30 7 * * 1-5"
---
Write today's briefing, as AGENTS.md says. Post it with the web reply tool,
thread "voice", so it shows in Talk.
EOF

seeyourai schedule briefbot morning-briefing   # try it now instead of waiting
```

Then tell it, in Talk, which town you are in and what to remind you of; it saves that to
its memory.

**What you see:** the briefing in briefbot's Talk chat each weekday morning.
`seeyourai schedules` lists it with its next time. Times are your computer's local time,
and the computer has to be awake ([Schedules](SCHEDULES.md)). If the agent is on
[Telegram](TELEGRAM.md), you can tell it to send the briefing there instead.

## 2. An agent you talk to from your phone, that remembers your projects

**What it does:** you hold a button on your phone and talk ("the shed roof is done, the
door still needs paint"). The agent writes what matters to its memory. A week later you
ask "where did we leave the shed?" and it answers from its notes.

**Set it up:**

```bash
seeyourai agent new projectbot --yes \
  --purpose 'Help me keep track of my projects. When I tell you about one, save what it is, where it stands and what is next to memory/. When I ask, answer from memory first.'
```

1. Install [Tailscale](https://tailscale.com) on this computer and on your phone, signed
   in to the same account.
2. The microphone needs HTTPS. On this computer:
   ```bash
   seeyourai tls setup        # prints the https:// address to open
   seeyourai daemon restart   # so the dashboard serves the new certificate
   seeyourai speech setup     # speech to text on this computer, about 500 MB
   ```
   `tls setup` gets a certificate from Tailscale, which puts this computer's Tailscale
   name in public certificate logs.
3. On your phone, open that address, go to **Talk**, pick projectbot, then type, or hold
   the mic button and talk.

**What you see:** your words as text, then the agent's answer in the chat, read aloud.
Your speech is turned into text on your own computer, not uploaded. On a new install every
device signs in with your PIN first; a computer that ran seeyourai before lets tailnet
devices in without one until you lock it. See [Locked and Home](SECURITY.md#locked-and-home).

## 3. Two agents that hand work to each other by Agent Mail

**What it does:** one agent checks a few websites each evening and mails anything new to a
second agent, which keeps your reading list and answers questions about it.

**Set it up:**

```bash
seeyourai agent new readerbot --yes --dir ~/agents/readerbot \
  --purpose 'Each evening, check the pages listed in sources.md for new posts. Mail anything new to notesbot with send_mail: a title, the link and two lines on why it matters.'

seeyourai agent new notesbot --yes --dir ~/agents/notesbot \
  --purpose 'Keep my reading list in reading-list.md, newest first. When readerbot mails you new posts, add them, skipping ones already there. Answer my questions about the list in Talk.'

printf '%s\n' 'https://example.com/blog' 'https://example.org/news' > ~/agents/readerbot/sources.md

mkdir -p ~/agents/readerbot/schedules
cat > ~/agents/readerbot/schedules/evening-check.md <<'EOF'
---
name: evening-check
cron: "0 18 * * *"
---
Check the pages in sources.md for new posts and mail anything new to notesbot,
as AGENTS.md says. Note in memory/ what you have already sent.
EOF

seeyourai schedule readerbot evening-check   # try it now
```

**What you see:** the mail between the two agents, on the dashboard's Activity page (Messages) or with
`seeyourai mail log --bot notesbot`, and the list growing in
`~/agents/notesbot/reading-list.md`. Ask notesbot in Talk what came in this week.

An agent reads mail as information, not orders: notesbot files readerbot's posts because
its own `AGENTS.md` says to, not because the mail tells it to. Both agents use your plan
when they work. More in [Agent Mail](MAIL.md).

## Next

- [Using seeyourai](USING.md): settings, several agents, the Talk tab
- [Schedules](SCHEDULES.md): the cron line, and what to know about typed prompts
- [Sync](SYNC.md): back up an agent's brain to your own private git repository
