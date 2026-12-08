# What you could do with it

Three everyday examples of always-on bots with memory, on your own machines. Each one
starts after [install](INSTALL.md) and **Set up this machine** on the dashboard. The bot
names are examples; use your own.

A bot made with `seeyourai bot new` gets its folder at `~/bots/<name>`, its instructions in
`AGENTS.md` (written from `--purpose`), and Talk and Bot Mail set up. **New bot** on the
dashboard does the same.

## 1. A morning briefing, on a schedule

**What it does:** every weekday at 7:30 a bot writes a short briefing (the forecast for
your town, and anything you asked it to remind you of) and posts it in Talk, where it
is waiting when you open the dashboard on your phone.

**Set it up:**

```bash
seeyourai bot new briefbot --yes \
  --purpose 'Each morning, write me a short briefing: the forecast for my town and any reminders I have given you. Under ten lines. Keep my town and my reminders in memory/.'

mkdir -p ~/bots/briefbot/schedules
cat > ~/bots/briefbot/schedules/morning-briefing.md <<'EOF'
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
and the computer has to be awake ([Schedules](SCHEDULES.md)). If the bot is on
[Telegram](TELEGRAM.md), you can tell it to send the briefing there instead.

## 2. A bot you talk to from your phone, that remembers your projects

**What it does:** you hold a button on your phone and talk ("the shed roof is done, the
door still needs paint"). The bot writes what matters to its memory. A week later you
ask "where did we leave the shed?" and it answers from its notes.

**Set it up:**

```bash
seeyourai bot new projectbot --yes \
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

**What you see:** your words as text, then the bot's answer in the chat, read aloud.
Your speech is turned into text on your own computer, not uploaded. Every device on your
tailnet can open this dashboard without a password; to ask each one for a PIN, see
[Sign-in](SECURITY.md#sign-in).

## 3. Two bots that hand work to each other by Bot Mail

**What it does:** one bot checks a few websites each evening and mails anything new to a
second bot, which keeps your reading list and answers questions about it.

**Set it up:**

```bash
seeyourai bot new readerbot --yes \
  --purpose 'Each evening, check the pages listed in sources.md for new posts. Mail anything new to notesbot with send_mail: a title, the link and two lines on why it matters.'

seeyourai bot new notesbot --yes \
  --purpose 'Keep my reading list in reading-list.md, newest first. When readerbot mails you new posts, add them, skipping ones already there. Answer my questions about the list in Talk.'

printf '%s\n' 'https://example.com/blog' 'https://example.org/news' > ~/bots/readerbot/sources.md

mkdir -p ~/bots/readerbot/schedules
cat > ~/bots/readerbot/schedules/evening-check.md <<'EOF'
---
name: evening-check
cron: "0 18 * * *"
---
Check the pages in sources.md for new posts and mail anything new to notesbot,
as AGENTS.md says. Note in memory/ what you have already sent.
EOF

seeyourai schedule readerbot evening-check   # try it now
```

**What you see:** the mail between the two bots, on the dashboard's Activity page (Messages & system) or with
`seeyourai mail log --bot notesbot`, and the list growing in
`~/bots/notesbot/reading-list.md`. Ask notesbot in Talk what came in this week.

A bot reads mail as information, not orders: notesbot files readerbot's posts because
its own `AGENTS.md` says to, not because the mail tells it to. Both bots use your plan
when they work. More in [Bot Mail](MAIL.md).

## Next

- [Using seeyourai](USING.md): settings, several bots, the Talk tab
- [Schedules](SCHEDULES.md): the cron line, and what to know about typed prompts
- [Sync](SYNC.md): back up a bot's brain to your own private git repository
