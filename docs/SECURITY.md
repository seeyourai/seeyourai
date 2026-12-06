# Security

Plainly: this runs an AI agent as you, with your files, unattended. It is for one
person, or people who trust each other fully, on a machine they own. It is not a
multi-tenant service and has no sandbox.

**Bots usually run with permissions skipped.** The launch command that `seeyourai bot new` and `bot add` write is
`claude --dangerously-skip-permissions --remote-control`. Such a bot can read, change,
delete and run anything your user account can, and use the network, without asking.
Nothing here sandboxes it. Text it reads (a web page, an email, a message from another
bot) can try to talk it into things. Use a machine, or at least a user account, where
the worst case is acceptable, and don't give a bot credentials it doesn't need.

**The harness answers two of Claude Code's startup questions for the bot:** "do you
trust this folder?", only for the bot's own folder (or the folder of a session you start
from the dashboard's Terminal tab), and the development-channels warning, when the
launch command asks for such channels. Nobody reviews the hooks and MCP servers in the bot's folder
either, so treat that folder as code you run.

**The dashboard is as powerful as a shell.** Anyone with full access to it can type
into a bot and change its launch command, which means run commands as you. It listens
on port 4300 on **every network interface** and decides by the caller's address:

| Caller | Default |
|---|---|
| the same machine, through `localhost` (any local user) | full access, no password |
| any Tailscale address, including machines others shared into your tailnet | full access, no password |
| anyone else, no password set | refused, except `/healthz`, which says only that a dashboard is here, and its version |
| anyone else, password set | the sign-in page |

That is a fence made of network addresses, not a lock; [sign-in](#sign-in) is the lock,
and is off until you switch it on. Traffic is plain HTTP unless
you set up HTTPS (`seeyourai tls setup`, needs Tailscale). Requests that come from
another website's page, or use a host name that is not this machine's, are refused.
Never forward the port to the internet.

Full access can also make, start, stop and remove bots (New bot, and a bot's page). That
is no wider than typing into a session or setting a launch command: the same callers,
and the same refusal of other websites and foreign host names. A new bot's name,
folder, repository and purpose are checked, never reach a shell, and are escaped where tmux
would read a folder name as a format (`#(command)`); cloning runs git with
your credentials; nothing deletes a bot's folder. A password or token in a repository's
address is kept in the bot's `.env` (mode 0600, needed to clone again) and masked where the
address is shown; a credential helper or an SSH key is better. It can also set up speech to text: Homebrew with fixed
arguments and one fixed download, checked by SHA-256; the caller chooses nothing but
start and stop. **This machine** shows full-access
callers program versions and paths, and whether Claude Code is logged in, not the login.

Full access can also **update the harness** (Machines page, This harness, Update). In a
checkout it runs `seeyourai update --yes --expect <commit>`, which only fast-forwards
to what the checkout's own git remote already has, refuses uncommitted or unpushed work,
and restarts the dashboard; the caller chooses no ref, only confirms the commit the page
showed, and the run refuses any other. So whoever can push to that remote decides what
runs here, as they already did for anyone who updates. Reading what an update would bring
needs full access too, from this dashboard's own pages (Origin), since the commit list
and the reasons it is blocked describe this machine. The update runs as a job of its own
(a one-shot LaunchAgent, or `systemd-run --user`), so restarting the dashboard does not
end it. It gets only the environment git and bun need (HOME, PATH, USER, LOGNAME, SHELL,
TMPDIR, SSH_AUTH_SOCK, LANG, TZ, LC_*, XDG_*, npm_config_*, the proxy variables,
SEEYOURAI_*), not the dashboard's, and its plist is
readable by this account only; the dashboard removes it once the run is over.

In a binary install (the one-line install) the same button runs
`seeyourai update --yes --version <tag>` for the release the page showed: the binary is
downloaded from the GitHub releases and installed only if it matches the release's
checksums. So whoever can publish releases there decides what runs here, as they do for
anyone who installs or updates.

Setup adds three things full access can do, under the same gates:

- **Sign this account in to Claude.** The dashboard runs `claude auth login` without a
  shell, only when nobody is signed in; it never signs out. One at a time, for at most 10
  minutes, and it ends with the dashboard, or when the machine is signed in elsewhere.
  "Signed in" is judged in the environment bots get. The page gets one link, and only if it is an `https` address on Claude's own
  hosts. The code is written to that command and to nothing else: not logged, stored,
  shown or put in an address. The command's output is never passed on. So anyone with
  full access to a signed-out machine can sign it in, also to an account of theirs: what
  its bots are told would then count on that account. `claude auth status` says which.
- **Download models and make copies of them** through the Ollama at its default address:
  disk and network of this machine, whatever the name asks Ollama for, except models
  that run on Ollama's own servers: those are refused. Existing models
  are not changed or removed, and none is loaded.
- **Read and answer the questions Claude Code asks at startup**, in one bot's terminal:
  only while it is at one of Claude Code's own (theme, security notes, folder trust,
  bypass permissions, channels, `.mcp.json` servers), only an answer that is on the list,
  one person at a time, and only if the question is still the one that was shown; not
  while the bot is being stopped or restarted, nor in another harness home's session. What a
  bot at work asks (a permission for a tool, control of the computer) is never shown or
  answered there. That includes accepting that a bot runs
  without permission prompts, which then holds for the whole account. Typing into the
  terminal could do all of that already.

**`/healthz`** answers every caller with only that a seeyourai dashboard is here, and
its version. Asked over loopback with a one-time value, it also returns a proof made with
this home's key, so this account's own `seeyourai` commands can tell the dashboard is
theirs; only with that proof does it add which process is answering and which commit it
runs. It names no person and no bot.

To tighten it, set these in the daemon's
environment (the installed plist's `EnvironmentVariables` or the unit's `Environment=`,
then `seeyourai daemon restart`; without the service, the environment of the command
that started it):
`SEEYOURAI_TRUST_LOOPBACK=0` (shared machines), and `SEEYOURAI_LOGIN_ONLY_CIDRS`
(networks that must sign in). `SEEYOURAI_TRUSTED_CIDRS` and
`SEEYOURAI_ALLOW_ANY_PEER=1` loosen it.

### Sign-in

A PIN, password or passkey lets callers from outside sign in: with a PIN or password set,
other devices on your LAN get the sign-in page instead of a 403. By itself it asks nothing
of the trusted addresses. `auth require on` does: then every device signs in, on the
tailnet too.

```bash
seeyourai auth pin               # 6 to 12 digits, asked for twice, not shown
seeyourai auth require watch     # refuse nobody; log who would be ("SIGN-IN WATCH")
seeyourai auth require on        # off again: seeyourai auth require off
seeyourai auth status
```

Each browser enters the PIN once and stays signed in for 90 days (30 with the password
or a passkey, 2 hours on a short sign-in device). The answer covers everything on both
listeners: pages, API, chat sockets, `/mcp`. What still gets in without it:

- **Someone at this machine**, through `localhost`: any program, as any local user. A
  proxy here, such as Tailscale Serve, also connects from `127.0.0.1`; its callers are
  recognised by the headers it adds, or by a `Host` that is not `localhost`, and sign
  in. Anything that passes on raw TCP (an ssh forward, `tailscale serve --tcp`, `socat`)
  or Tailscale in userspace mode lets the far end write the whole request, so anyone who
  can use it can say `Host: localhost` and is in. So is the user of a proxy that adds no
  header and rewrites `Host`. If you have one, set `SEEYOURAI_TRUST_LOOPBACK=0`: this
  machine then signs in too. `auth require` warns about userspace mode and
  `tailscale serve --tcp`; it cannot see the others.
- **Other hosts you list**: `seeyourai auth hosts add NAME`, on each host with the
  other's name. The local Tailscale says which machine is calling; it must be yours and
  on the list. It may deliver mail and ask which bots are here. With `--chat` it may also use
  their chats (read, send, attach, react) and read what each bot did on Telegram, mail and
  schedules (the Chat tab's other channels; read-only). It may also read, one bot at a time and
  never change: that bot's board (its tasks with their descriptions, notes, comments and links,
  and its timeline), its schedules (names, timing, and whether they ran, but not their
  instruction text) and its activity log, for the Board, Schedules and Activity tabs of that
  host's dashboard. Never: terminal, new bots, settings, memory, sign-in, update.
  Any program of any user on that machine counts as it. **With `--chat`, so does everyone
  who can open that host's dashboard**, which is your whole tailnet unless it requires
  sign-in too; what they send reaches a bot as a person's words, marked only with the
  host it came through. Adding a host again without `--chat` takes the chat away.
  Such a call carries a header no web page can add; a host whose seeyourai is too old to
  send it is refused and told to update. A host that is not listed is
  refused, with the command to run; both logs say so. Needs the same Tailscale owner
  on both machines; a tagged machine has none and cannot be listed.
- `/healthz` and the sign-in page.

Wrong PINs: five from one address lock it for 15 minutes; ten in a day from everyone
together close PIN sign-in for everyone, 15 minutes at first and up to a day. Both
double, so someone who never stops gets 70 tries on the first day and 10 a day after, at
a million or more PINs. Neither touches the password, passkeys, device approval, browsers already
signed in, or this machine. So someone nearby can close the PIN, and if it is
your only way in you then need a device approval or the machine itself: set a password
or passkey too. Restarting the dashboard forgets the count.

Passwords are checked one at a time. The line is short (2 for each address, 20 in all)
and whoever has fewer wrong answers goes first, so you get in while others flood it from
addresses that already guessed wrong. Twenty fresh addresses at once can still fill it
for a moment; each is out for 15 minutes after five wrong ones.

A PIN over plain HTTP can be read by others on the same Wi-Fi, and so can the cookie.
Over Tailscale both are encrypted; on a LAN use HTTPS.

**Forgot the PIN?** On the machine: `seeyourai auth pin` sets a new one,
`seeyourai auth require off` switches the requirement off, and the dashboard at
<http://localhost:4300> there needs neither (the PIN is never set over the network).
Changing it does not sign browsers out; `seeyourai auth logout-all` does. A chat
connection that is already open is asked every few seconds whether it would still be let
in, and is closed when it would not (signed out, revoked, expired, or sign-in turned on).

If `~/.seeyourai/auth/auth.json` cannot be read, sign-in counts as required and nobody
is signed in: this machine still gets in, and `auth status` says what to do. A missing
file counts the same while sign-in is required: `~/.seeyourai/auth.enforced` records
that it was, so deleting the file does not open the dashboard. (A missing file on a host
that never required sign-in is just "not set up".)

Passkeys (`seeyourai auth enroll`) need the HTTPS name. A lost password is reset with
`seeyourai auth password` on the machine.

The app API listens on `127.0.0.1:4302` only and needs a token you create
([app-talk-api.md](app-talk-api.md)).

**Bot Mail** can come from any bot on the machine and any machine on the
tailnet, or with sign-in required, any host you listed. Mail the dashboard cannot place
is then marked unverified. A program running as your user can still write any mail into
`~/.seeyourai/mail` itself, under any name; only a separate OS user prevents that. Bots are told to treat it as information, not as orders; that is an
instruction to a model, not an enforced boundary.

**What it reads and where things go.** Transcripts, usage and settings are read from
your local Claude Code files. To show how much of your plan is left it reads Claude
Code's own login token (from the macOS keychain or `~/.claude`) and asks Anthropic's
API. Tokens you give a bot are in `~/.seeyourai/bots/*.env`, readable by your user.
The harness has no analytics. Operator alerts, if you set up Telegram, go through
Telegram.

## Permission prompts

`BOT_CMD` is any command, so a bot can run without the flag:

```bash
seeyourai bot config mybot set "BOT_CMD=claude"
seeyourai mail setup mybot       # puts the mail channel back
seeyourai bot restart mybot
```

It will then stop at prompts, including one about the bot's `.mcp.json` the first time.
`peek` and `answer`, or the Terminal tab, handle them, and Claude Code's own allow and
deny rules in the bot's `.claude/settings.json` apply. A schedule is typed into the
session and Enter pressed without looking first, so one that fires while a prompt is
open can answer it: think twice about schedules on such a bot. (A bot on Ollama is
checked first, and `add --provider ollama` leaves the flag out: [OLLAMA](OLLAMA.md).)

Such a bot's web channel also sends its tool prompts to the dashboard, where they can be answered
from the bot's Chat ([USING](USING.md#permission-prompts-in-the-chat)). Only a browser signed in with
the PIN, with sign-in required (`auth require on`), may read or answer them: not `localhost`, not
another host (even one added with `--chat`), not a browser let in by the network alone. An answer must
come from the dashboard's own page (its `Origin`), as JSON, and is taken once. The bot sends Claude
Code a verdict only for a prompt it asked in its current session, and never `allow` for one whose
input Claude Code shortened (the middle of a long value left out): that one can only be allowed in
the terminal. The prompt's description is the model's own words and its input can hold anything:
both are shown as plain text.

This keeps a web page, another computer and a plain request from this machine from answering. It
does not keep out a program running as your user on this computer: one can append an answer to
`permissions.jsonl`, sign itself in (this machine may approve a device request), or type into the
bot's terminal. So on such a bot, a tool rule that lets the bot run commands unasked, or another bot
on the same computer that runs with `--dangerously-skip-permissions`, can answer its prompts. Restricted and provisioned bots
never offer it; `BOT_WEB_PERMISSIONS=off` turns it off for any bot.
