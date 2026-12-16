# Security

Plainly: this runs an AI agent as you, with your files, unattended. It is for one
person, or people who trust each other fully, on a machine they own. It is not a
multi-tenant service and has no sandbox.

**A new agent runs in Claude Code's auto mode.** The launch command that `seeyourai agent new` and
`agent add` write is `claude --permission-mode auto --remote-control`. Routine work goes ahead
without asking; a check (a second model) looks at each action that could do harm and stops the
ones that look risky, and the agent tells you in the chat you are talking in. That check is a
judgment, not a sandbox: in our tests it let through risky commands the person had asked for in
plain words ([Permission prompts](#permission-prompts)). An agent still acts as your user account,
and text it reads (a web page, an email, a message from another agent) can try to talk it into
things. Use a machine, or at least a user account, where the worst case is acceptable, and don't
give an agent credentials it doesn't need. Who can send an agent a message at all is set out in
[Who can talk to an agent](WHO-CAN-TALK.md).

**The `seeyourai` binary does not load files from the folder it is run in.** It is built with Bun's `bunfig.toml`, `.env`, `tsconfig.json` and `package.json` autoload off, so running it inside a cloned repo or a job's folder cannot run that folder's code or change its settings; a checkout is started with `--no-env-file` and its own bunfig.

**Bypass is a choice per agent, never the default.** Settings → Permissions → "Skip all
permission checks (dangerous)", in your own signed-in session, or `seeyourai agent permissions
<agent> bypass` typed by you at a terminal, launches it with `--dangerously-skip-permissions`: no
check and no question at all, it can read, change, delete and run anything your user account
can. Agents made before auto mode was the default switch to auto mode at their next restart,
unless auto mode cannot run on their model ([Existing agents](#existing-agents)).

**The harness answers two of Claude Code's startup questions for the agent:** "do you
trust this folder?", only for the agent's own folder (or the folder of a session you start
from the dashboard's Terminal tab), and the development-channels warning, when the
launch command asks for such channels. Nobody reviews the hooks and MCP servers in the agent's folder
either, so treat that folder as code you run.

**The dashboard is as powerful as a shell.** Anyone with full access to it can type
into an agent and change its launch command, which means run commands as you. It listens
on port 4300 on **every network interface**. Who gets in depends on the computer's
**profile**, [Locked or Home](#locked-and-home):

| Caller | Locked (new installs) | Home (installs from before profiles) |
|---|---|---|
| a browser on the same machine (`localhost`) | the sign-in page | full access, no password |
| a program on the same machine (an agent, the CLI, `curl`) | bot-level access, never the owner's switches | full access, never the owner's switches |
| any Tailscale address, including machines others shared into your tailnet | the sign-in page | full access, no password, unless sign-in is required; never mail delivery (below) |
| another computer you listed (`seeyourai auth hosts add`), or an enrolled worker (mail only) | mail, its agent list, and what you allowed it | the same |
| anyone else | the sign-in page, or refused when nothing to sign in with is set up | the same |

A board change is credited to you only when it comes from you: a browser or device you signed in or approved, or this computer where it is yours (Home profile, or sign-in off). A change from a program on this computer in the Locked profile, or from a member, is kept and labelled as theirs.

`/healthz` answers everyone, with only that a dashboard is here and its version. Network
addresses are a fence, not a lock; [sign-in](#sign-in) is the lock. Traffic is plain HTTP unless
you set up HTTPS (`seeyourai tls setup`, needs Tailscale). Without Tailscale,
`seeyourai tls setup --self-signed` gives you HTTPS on your LAN: traffic is encrypted
on the network, but the device cannot verify the server (browsers warn once, and
passkeys do not work); Tailscale is better. Requests that come from
another website's page, or use a host name that is not this machine's, are refused.
Never forward the port to the internet.

### Locked and Home

A new install is **Locked**: every browser signs in, this machine's own too; the
trusted-address settings `SEEYOURAI_TRUSTED_CIDRS` and `SEEYOURAI_ALLOW_ANY_PEER` are
ignored (the dashboard's log says so, naming the setting, never its value); and the
Terminal tab, a shell as you, is off until you turn it on. Programs on this machine keep
working as before: agents, schedules and the `seeyourai` command get the bot-level API.
Before the first browser can sign in, set a PIN on the machine: `seeyourai auth pin`.

A computer that ran seeyourai before is **Home**: it keeps the behaviour it had, so an
update never locks anyone out. Its dashboard shows a banner saying devices get in without
signing in (and that this includes Terminal), with **Lock it down**. That asks you to set
a PIN first if there is none, then to sign in on that browser, then to confirm. You can go
back on the Sign-in & devices page, or in a terminal:

<img src="media/access-banner-phone.webp" alt="The banner on Home, on a phone" width="260"> <img src="media/access-lock-confirm-phone.webp" alt="The Lock it down confirm" width="260">

```bash
seeyourai auth profile           # which one, and whether Terminal is on
seeyourai auth profile locked    # or: home
seeyourai auth terminal off      # or: on
```

A new install is told apart from an old one by what earlier runs leave in
`~/.seeyourai` (the sign-in folder, the daemon's key, agents); the installer itself leaves
none of it. The choice is kept in `~/.seeyourai/auth/auth.json`.

**Who gets in is the owner's decision, in both profiles.** The profile, Terminal on or
off, approving, denying and revoking devices, the short sign-in list: on the dashboard
these need a browser that is **signed in**, and a program on this machine is refused,
however it asks. That is on purpose: an agent is a program on this machine, and an agent asked
in chat to "let that other device in for five minutes" must not be able to. In a
terminal, `seeyourai auth` commands that change any of this, and listing or removing
another computer, ask for the PIN or password first, and refuse when there is no
terminal to ask at (a script, an agent's shell). The Terminal routes, writing an agent's
settings and showing its secrets check for themselves as well, not only at the door: in
Locked they need the signed-in owner too. Turning push notifications on or off for a
device (which sends the agents' messages to an address outside this machine) and choosing
which agents notify you need a signed-in browser in both profiles.

What this does not do: an agent runs as your user, so it can still edit the files in
`~/.seeyourai` or the daemon's service file directly. Locked takes away the supported
ways to widen access, and the instructions that pointed agents at them; it is not a
sandbox (see the top of this page). Agents are also told, in their built-in instructions,
that access and sign-in belong to their human.

### Remote sign-in and pairing scopes

By default, PIN and password sign-in (`POST /auth/pin`, `POST /auth/password`) only work from a
browser at this machine (direct loopback). Other devices pair via QR code / approval or use a
passkey (note: WebAuthn passkeys require a hostname, not an IP address). Existing sessions keep
working, and direct loopback on this machine always keeps PIN/password sign-in so an install with
only a PIN can still sign in locally to pair other devices. To opt in to remote PIN/password
sign-in, the owner can turn it on from the Sign-in & devices page or in a terminal:

```bash
seeyourai auth remote-signin pin,password   # or: none
```

<img src="media/pairing-login-remote-phone.webp" alt="Sign-in page from another device pointing to QR pairing" width="260"> <img src="media/pairing-approve-scope-phone.webp" alt="Approve page with device scope choice" width="260"> <img src="media/pairing-access-scopes-phone.webp" alt="Sign-in & devices page showing sessions with scopes" width="260">

Every signed-in browser has one of four **access levels**. Ours come first, GitHub's name for the
same idea in brackets:
- **Chat only** (Read): view the dashboard and chat with agents (`/api/chat/*`, `/ws/chat/*`, `/api/voice/*`, read-only views); no Terminal, no settings, no restarts, no config/`BOT_CMD`/schedules/file writes.
- **No Terminal** (Write, the default for an approved device): everything except Terminal (`/api/terminal*`, `/ws/terminal/*`, `send-command`) and the owner-only list below.
- **Full** (Maintain): Terminal, the launch command, secrets, and answering an agent's permission prompts. Full is not the owner.
- **Owner** (Admin): decides who gets in. Only Owner can approve, deny or revoke devices, change a device's level, change the profile, switch Terminal on or off, turn on remote sign-in or HTTPS-only, turn on bypass mode, change Bill to, add workers or run local jobs. Full also keeps the agent browser (live view and takeover); push and per-agent notification settings stay open to any signed-in browser.

Short how-to: [Access levels and Owner](USING.md#access-levels-and-owner).

A browser that signs in with the PIN, password, a passkey or the recovery code is **Owner**.
Sessions stored before this level existed follow the same rule: one with no stored level (a PIN,
password, passkey or recovery-code sign-in) is Owner, and an approved device keeps the level it was
approved at, so a device approved at Full stays Full and can no longer approve others. **Never Owner:**
this machine's own programs (agents, the CLI without a terminal), the network alone (sign-in off or
only watched), another computer relaying, and a worker. Owner is per computer. Be plain about what this is: a Full device has a real shell, so Owner keeps honest devices in
their lane but is not a wall against a hostile Full device. Signing in with the PIN, password or a
passkey from a Full device gives that browser an Owner session in place of its device cookie (the
device's approval stays). A refusal for lack of
Owner says "needs Owner" and opens the sign-in sheet in place.

**Granting and taking away Owner.** An approved device is raised with **Make Owner** on its row
on the Sign-in & devices page (or `seeyourai auth owner grant <id>`, or approving with `--scope owner`).
- *Fresh proof.* Granting, approving as Owner, turning bypass on and loosening the profile from Locked to Home ask the Owner to sign in again, even from an Owner browser: the sign-in must be under 5 minutes old, otherwise the sheet opens ("Confirm it's you"). At a terminal the PIN, password or Touch ID is asked as for any change.
- *HTTPS only.* Only a request that was made over the https address can be approved as Owner (its id and secret never crossed plain http); one made over http is refused with "ask again from the https address". If an Owner approval is collected over plain http anyway, the approval is cancelled, so a copy of its secret seen on http is useless on https. Behind Tailscale Serve the daemon sees https only through the forwarded-protocol header from this computer, which a program on this computer could also send; it can still only collect what the owner approved as Owner with a fresh proof, and the other Owner devices are told.
- *30 days.* Owner sessions last 30 days (a PIN, password or passkey sign-in too). A raised device falls back to Full when its Owner ends, until it signs in again.
- *Told.* Every other Owner device gets a push notification, and the alert channel (the computer's own agent to the owner) gets a message: "<device> is now Owner on this computer. Not you? Revoke." The new device is not told. A notice that reached no one is kept and tried again (up to 20 tries, a few seconds apart), then dropped with a loud line in the dashboard log.
- *This Mac's own browser.* `seeyourai auth browser`, at a real terminal (Touch ID, else the Mac password; on Linux the PIN, password or recovery code, as for any change; with none of these available, such as inside tmux or under an agent, it refuses), prints a link `http://localhost:<port>/auth/local/<token>` good for 2 minutes and once (stored only as a digest), and a short code the page shows so the person can match the two. It works only for a request from loopback, with Host `localhost` (the passkey step needs that name; `127.0.0.1` is refused there) and no forwarded or proxy header: a request that came through Tailscale Serve or any proxy is refused. It signs that browser in as Owner for this computer and offers "Add a passkey (Touch ID)", registered for `localhost` and labelled "This Mac's browser passkey". The dashboard has the same step as a button (Settings, Sign-in & devices, "Add a passkey"): it is allowed only for an Owner session whose own sign-in (PIN, password or passkey) is under 5 minutes old, checked from the stored session at both the begin and the finish call; an older one is asked to sign in again first (the same proof as making a device Owner), and the one-time link keeps working. The same button on an https address registers a passkey for that address, with the same proof (a registration from an enrollment code is unchanged). Loopback alone is never Owner (a program running as you can call the API). Setting up needs the terminal step, so a headless browser cannot enrol through the sanctioned path; it does not stop a program that can already write `auth.json` (see below). The passkey is marked local-only: it is listed and accepted only for sign-in at `localhost` (the origin, including the port, is checked), never on another address, and the passkeys of other addresses are not offered there. It is never counted as a way in for the lock-out checks (removing the last PIN, password or remote passkey is refused even if one exists). Spending the link tells the other Owner devices at once, and the Sign-in & devices page lists the passkey with a Remove button, which also ends every session made at localhost, PIN and password sign-ins included.
  - *A cookie on localhost goes to every localhost port.* Cookies are not scoped to a port, so any program serving on any localhost port (a dev server an agent starts, a page in an agent link) is sent the Mac's session cookie. So every sign-in made over a loopback Host (`localhost`, `127.0.0.1`, `[::1]`), by link, passkey, PIN, password or recovery code, makes a session marked local that lasts 12 hours at most, not 30 days. Once its sign-in is more than 5 minutes old, the gate treats it as chat-level only: the shell and terminal socket, send-command, `/mcp`, schedules, new agents, jobs, mail and boards, and every Owner action, are refused until the person signs in again (the Touch ID sheet, "Confirm it's you"). That narrows a stolen cookie, it does not remove it: for 12 hours it can still chat and read what chat-level allows. Binding such a session to a second secret kept per port is possible but not built.
  - *The passkey's own data is checked, not proven.* On registration the server checks the authenticator data: made for `localhost`, user present, user verified. A software authenticator can set those flags, so this is a check on the honest path. The passkey expires after 90 days; the terminal step makes a new one.
  - *`auth.json` has no integrity protection.* A program that can write it as you can add a passkey or a session directly, so all of this raises the bar for the sanctioned paths only.
- *Taken away.* **Revoke** on a row, or **Sign out all Owner devices** (`seeyourai auth owner revoke --all`), ends the sessions and closes their open terminals, chats, agent-browser views and remote chats at once. A revoke made at a terminal (another process) is picked up by the dashboard within a few seconds (its socket sweep). Sign-in methods (PIN, password, passkeys, recovery code) are untouched, and this computer's console always works, so the owner can never be locked out.

Limited levels (`no-terminal`, `chat`) are enforced at the gate and route layer with a
default-deny allowlist (`src/lib/access/scope-policy.ts`) and are never treated as the owner. The
owner can change or revoke any session's level on the Sign-in & devices page.

Full access can also make, start, stop and remove agents (New agent, and an agent's page). That
is no wider than typing into a session or setting a launch command: the same callers,
and the same refusal of other websites and foreign host names. A new agent's name,
folder, repository and purpose are checked, never reach a shell, and are escaped where tmux
would read a folder name as a format (`#(command)`); cloning runs git with
your credentials; nothing deletes an agent's folder. A password or token in a repository's
address is kept in the agent's `.env` (mode 0600, needed to clone again) and masked where the
address is shown; a credential helper or an SSH key is better. It can also set up speech to text: Homebrew with fixed
arguments and one fixed download, checked by SHA-256; the caller chooses nothing but
start and stop. **This computer** (on the New agent page) shows full-access
callers program versions and paths, and whether Claude Code is logged in, not the login.

Full access can also **update the harness** (Computers page, This harness, Update). In a
checkout it runs `seeyourai update` pinned to the shown commit with `--expect`, which only fast-forwards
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
`seeyourai update --version <tag>` for the release the page showed. The binary is
downloaded from the GitHub releases and installed only if it matches the release's
checksums. So whoever can publish releases there decides what runs here, as they do for
anyone who installs or updates.

Setup adds three things full access can do, under the same gates:

- **Sign this account in to Claude.** The dashboard runs `claude auth login` without a
  shell, only when nobody is signed in; it never signs out. One at a time, for at most 10
  minutes, and it ends with the dashboard, or when the machine is signed in elsewhere.
  "Signed in" is judged in the environment agents get. The page gets one link, and only if it is an `https` address on Claude's own
  hosts. The code is written to that command and to nothing else: not logged, stored,
  shown or put in an address. The command's output is never passed on. So anyone with
  full access to a signed-out machine can sign it in, also to an account of theirs: what
  its agents are told would then count on that account. `claude auth status` says which.
- **Download models and make copies of them** through the Ollama at its default address:
  disk and network of this machine, whatever the name asks Ollama for, except models
  that run on Ollama's own servers: those are refused. Existing models
  are not changed or removed, and none is loaded.
- **Read and answer the questions Claude Code asks at startup**, in one agent's terminal:
  only while it is at one of Claude Code's own (theme, security notes, folder trust,
  bypass permissions, channels, `.mcp.json` servers), only an answer that is on the list,
  one person at a time, and only if the question is still the one that was shown; not
  while the agent is being stopped or restarted, nor in another harness home's session. What a
  agent at work asks (a permission for a tool, control of the computer) is never shown or
  answered there. That includes accepting that an agent runs
  without permission prompts, which then holds for the whole account. Typing into the
  terminal could do all of that already.

**`/healthz`** answers every caller with only that a seeyourai dashboard is here, and
its version. Asked over loopback with a one-time value, it also returns a proof made with
this home's key, so this account's own `seeyourai` commands can tell the dashboard is
theirs; only with that proof does it add which process is answering and which commit it
runs. It names no person and no agent.

To tighten it, set these in the daemon's
environment (the installed plist's `EnvironmentVariables` or the unit's `Environment=`,
then `seeyourai daemon restart`; without the service, the environment of the command
that started it):
`SEEYOURAI_TRUST_LOOPBACK=0` (shared machines), and `SEEYOURAI_LOGIN_ONLY_CIDRS`
(networks that must sign in). In Home, `SEEYOURAI_TRUSTED_CIDRS` and
`SEEYOURAI_ALLOW_ANY_PEER=1` loosen it; in Locked they are ignored.

### Sign-in

A PIN, password or passkey lets callers from outside sign in: with a PIN or password set,
other devices on your LAN get the sign-in page instead of a 403. In Home, by itself it asks
nothing of the trusted addresses. `auth require on` does: then every device signs in, on the
tailnet too. Locked always requires it, this machine's browsers included.

```bash
seeyourai auth pin               # 6 to 12 digits, asked for twice, not shown
seeyourai auth require watch     # refuse nobody; log who would be ("SIGN-IN WATCH")
seeyourai auth require on        # off again: seeyourai auth require off
seeyourai auth status
```

Each browser enters the PIN once and stays signed in for 30 days (the same with the password
or a passkey, 2 hours on a short sign-in device). The answer covers everything on both
listeners: pages, API, chat sockets, `/mcp`. What still gets in without it:

- **Someone at this machine**, through `localhost`: any program, as any local user (in
  Locked, a browser here signs in too, and a program gets the bot-level API only). A
  proxy here, such as Tailscale Serve, also connects from `127.0.0.1`; its callers are
  recognised by the headers it adds, or by a `Host` that is not `localhost`, and sign
  in. Anything that passes on raw TCP (an ssh forward, `tailscale serve --tcp`, `socat`)
  or Tailscale in userspace mode lets the far end write the whole request, so anyone who
  can use it can say `Host: localhost` and is in. So is the user of a proxy that adds no
  header and rewrites `Host`. If you have one, set `SEEYOURAI_TRUST_LOOPBACK=0`: this
  machine then signs in too. `auth require` warns about userspace mode and
  `tailscale serve --tcp`; it cannot see the others. With sign-in off (Home), a request
  that reaches `localhost` through such a proxy is judged by the address the proxy says it
  came from, never as this machine; one that does not say is refused.
- **Other hosts you list**: `seeyourai auth hosts add NAME`, on each host with the
  other's name. The local Tailscale says which machine is calling; it must be yours and
  on the list. It may deliver mail and ask which agents are here. With `--chat` it may also use
  their chats (read, send, attach, react) and read what each agent did on Telegram, mail and
  schedules (the Chat tab's other channels; read-only). It may also read, one agent at a time and
  never change: that agent's board (its tasks with their descriptions, notes, comments and links,
  and its timeline), its schedules (names, timing, and whether they ran, but not their
  instruction text) and its activity log, for the Board, Schedules and Activity tabs of that
  host's dashboard. Never: terminal, new agents, settings, memory, sign-in, update.
  Any program of any user on that machine counts as it. **With `--chat`, so does everyone
  who can open that host's dashboard**, which is your whole tailnet unless it requires
  sign-in too; what they send reaches an agent as a person's words, marked only with the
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

**HTTPS only for other devices.** On a new install, plain HTTP on port 4300 answers only
this computer (`isDirectLocal`) and host-to-host calls between listed computers
(`/api/mail`, `/api/identity`, fleet, and remote chat). Other devices on the LAN or tailnet
must use the HTTPS listener on port 4301 (`seeyourai tls setup` or `seeyourai tls setup --self-signed`):
a `GET` for a page is redirected (`308`) to `https://<host>:4301` when TLS is serving, and
APIs, `POST`s, and WebSocket upgrades get `403` (`https-only`). `/healthz` still answers
on HTTP with the version only, and session cookies set over HTTPS carry `Secure`. Existing
installs keep plain HTTP allowed until the owner turns it on (only possible while TLS is
serving), on the Sign-in & devices page or in a terminal:

```bash
seeyourai auth https-only on    # or: off
```

<img src="media/https-only-access-phone.webp" alt="Sign-in & devices page showing the HTTPS-only toggle on a phone" width="260"> <img src="media/https-only-access-desktop.webp" alt="Sign-in & devices page showing the HTTPS-only toggle on desktop" width="460">

**Forgot the PIN?** On the machine, `seeyourai auth pin` sets a new one; like every
command that changes access it first asks for the PIN, the password or the recovery code,
any one of them. The PIN is never set over the network. If you have lost all of them, stop
the dashboard and move both `~/.seeyourai/auth/auth.json` and `~/.seeyourai/auth.enforced`
away (move both: leaving `auth.enforced` behind gives the damaged state, where sign-in is
required and nobody is signed in). Sign-in then starts over with nothing set up, and it says so.
The profile (Home or Locked) is kept, because it is recorded beside the folder in
`~/.seeyourai/auth.profile`; the PIN, password, recovery code, passkeys, devices, sessions,
listed computers, HTTPS-only and remote sign-in settings are cleared. After a reset on Home,
no sign-in is required until you set a PIN and turn it on. Delete `auth.profile` too to have the
profile decided again from what is on disk (a computer used before gets Home).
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

**QR pairing (`/approve`).** When sign-in is on, the sign-in page shows a QR code
("Approve from your phone") built in the browser from the page's own origin and the
request's public id (`/approve?id=…`). The browser's 32-byte secret stays in that
browser's `localStorage` and is never in the QR code. Scanning the code only opens
`/approve`, which requires a signed-in full-access session (otherwise it redirects through
`/login?next=…` and back) and displays the requesting browser's sanitized name, browser
summary, address and short code. Scanning never approves; only tapping **Approve**
(`POST /api/devices/approve`, same-origin JSON, full access) lets that one browser claim
its session once. Codes expire in 15 minutes and are single-use.

**Terminal, per device.** The Terminal page types into agents and opens a full terminal (a
tmux client in a PTY on this computer) from the browser. Each approved device has a
**Terminal** switch on Sign-in & devices, on unless you turn it off; turning it off, or
revoking the device, closes its open terminals at once. It covers typing a line, the agent
page's slash commands, ad-hoc sessions and the full terminal; watching a pane is not covered. Only a signed-in owner can
change it, never this machine's own processes (so never an agent). The full terminal also
needs an Origin from this dashboard's own page. With sign-in off, every browser has it, as
before. The full terminal opens view only:
keys are dropped, by the page and by the daemon, until you press Start typing, and it goes
back to view only after 5 minutes without a key. Each terminal opened and closed is logged.

The app API listens on `127.0.0.1:4302` only and needs a token you create
([app-talk-api.md](app-talk-api.md)).

**Agent Mail** can come from any agent on the machine and, from other machines, only one
this computer trusts: one you listed (`seeyourai auth hosts add`), an enrolled worker, or the
primary it works for, named by Tailscale from the connection, with sign-in on or off. Anything
else is refused, logged and counted on the Computers page; see
[MAIL](MAIL.md#which-computers-may-mail-here). With sign-in required, mail a program on this
machine posts to the daemon is marked unverified. A program running as your user can still write any mail into
`~/.seeyourai/mail` itself, under any name; only a separate OS user prevents that. Agents are told to treat it as information, not as orders; that is an
instruction to a model, not an enforced boundary.

**What it reads and where things go.** Transcripts, usage and settings are read from
your local Claude Code files. To show how much of your plan is left it reads Claude
Code's own login token (from the macOS keychain or `~/.claude`) and asks Anthropic's
API. Tokens you give an agent are in `~/.seeyourai/bots/*.env`, readable by your user.
The harness has no analytics. Operator alerts, if you set up Telegram, go through
Telegram.

### Fingerprint on the Android app

In the Android app an Owner session on the https address can confirm "it's you" with the phone's fingerprint instead of the
PIN. Settings, Sign-in & devices, **Use fingerprint on this phone** (asked for under a fresh proof) makes an EC P-256
signing key in the phone's Keystore: one per computer, never exported, usable only after a strong biometric (no screen-lock
fallback), turned off by Android when a fingerprint is added or removed. The computer keeps its public key against that one
session (`deviceKeys` in `auth.json`, at most one per session, gone with the session). To confirm, it sends a one-time
challenge (32 random bytes, 60 seconds, used once, tied to the session); the app signs
`seeyourai-device-key-v1|proof|<origin>|<challenge>` and the computer checks the signature. A good one counts as a fresh proof
for the same five minutes a PIN gives. The app builds the signed text itself from the address it was set up for; a signature for
another address or purpose does not verify. An approved device has no sign-in of its own, so its fingerprint is its only fresh
proof, and it cannot add a key without one (it is asked to sign in first, when a way to sign in is open). Enrolling and confirming work only on an https session; an older session on https that was not marked secure is asked to sign in again, which makes one. A wrong fingerprint proof does not count toward the sign-in lockout: the caller is already a signed-in Owner and a signature cannot be guessed. Members never reach it.

The key follows the owner's next sign-in. Signing in again with the PIN, password or a passkey over https, with the old session's
cookie still valid, moves that session's key to the new session in the same write and ends the old session. This is for an
Owner session on the same address only: a key never moves from a person's or other session, across addresses, or to a sign-in
that arrives without the old cookie. A key whose session has ended (sign-out, a PIN change, expiry) is deleted.

The status route (`GET /api/devices/key/status`) says `canEnroll` and, when it is false, a one-line `reason` (not https, an
plain http, or no way to sign in again from here); Settings shows the reason instead of the button.
On the phone, a new key is made beside the old one and only replaces it (`auth.commit`) after the computer has accepted it;
backing out or a refusal (`auth.discard`) leaves the old key alone.

The key's Android attestation chain is sent when the key is made and kept with it. It is not checked yet, so today the computer
trusts that the key was enrolled under a fresh proof, not that it is held in hardware.

## Permission prompts

An agent answers Claude Code's permission prompts one of two ways, set per agent and applied when it
next restarts:

```bash
seeyourai agent permissions mybot          # which one it uses now
seeyourai agent permissions mybot auto     # the default for a new agent
seeyourai agent permissions mybot bypass   # no checks at all
seeyourai agent restart mybot
```

The same switch is in the dashboard, Settings → Permissions:

![An agent's Permissions setting: Auto, the default, or Bypass](media/bot-permissions-phone.webp)

Only your own signed-in session
may turn bypass on there: not `localhost`, not an agent, not another computer, not a browser let in
by the network alone, and not the raw launch-command editor from any of those either. In a
terminal, `bypass` asks you to type the agent's name, and refuses inside an agent's session and with
nobody at the terminal. Turning it back to auto is allowed from anything with full access. A
locked-down agent (provisioned, or `--restricted`) and an agent on a local model keep their own
settings and the switch leaves them alone.

Your choice is saved in the agent's declaration as `PERMISSIONS=bypass` (or `PERMISSIONS=auto`),
beside its launch command.

### Existing agents

Before auto mode, every new agent got `--dangerously-skip-permissions`, so an existing agent that
has it cannot be told apart from one whose owner chose it. Each one is treated as having it by
default and switched to auto mode once:

- **When.** The dashboard does it when it starts, which `seeyourai update` makes it do, and each
  agent's own supervisor does it again when the agent restarts. Nothing is restarted for it: a
  running agent keeps skipping checks until its next restart, and its page says "Switches to auto
  mode at its next restart" until then.
- **What changes.** Only the permission words of `BOT_CMD`: `--dangerously-skip-permissions`
  becomes `--permission-mode auto`, every other word stays. `PERMISSIONS=auto` is written
  beside it. Running it again changes nothing.
- **Keeping bypass.** Choose "Skip all permission checks (dangerous)" in Settings → Permissions,
  or `seeyourai agent permissions <agent> bypass` at your terminal. That writes
  `PERMISSIONS=bypass`, and an agent with it is never switched. Without it the skip flag is switched
  back at the next start, even when it was put back by hand. Writing `PERMISSIONS=bypass`
  through the dashboard's config editor needs your signed-in session, like the switch.
- **Left exactly as they are:** a locked-down agent (provisioned, or `--restricted`); an agent on a
  local model (`BOT_PROVIDER`); and an agent whose launch command sets permissions its own way
  (`--settings`, `--permission-mode`, `--permission-prompt-tool`, `--allowedTools`,
  `--disallowedTools` or `--tools`).
- **A model without auto mode.** Claude Code does not refuse auto mode on such a model: it
  starts in `default` mode and asks before nearly every command, and an agent nobody is watching
  then waits for answers. So an agent whose model is not known to have auto mode keeps skipping all
  checks, and its page and Home say so: "This agent can't use auto mode on Haiku 4.5, so it still
  skips all permission checks". Change its model, or confirm with "Skip all permission checks" in Settings → Permissions. Known to have
  auto mode: no model named (Claude Code's default), the `opus`, `sonnet` and `fable` aliases,
  and Opus, Sonnet or Fable 5 and later, Haiku 5.5 and later. The model is read from `--model`,
  `ANTHROPIC_MODEL` in front of the command, and the `model` (or `env`) of the agent folder's
  `.claude/settings.local.json`, `.claude/settings.json` and your `~/.claude/settings.json`. A
  agent sent to another endpoint (`ANTHROPIC_BASE_URL`, Bedrock, Vertex) is kept too.

![An agent page on a phone: this agent can't use auto mode on Haiku 4.5, so it still skips all permission checks, with a Decide button](media/bot-permission-warning-phone.webp)

**What auto mode does.** Claude Code's own allow, ask and deny rules (the agent's
`.claude/settings.json`) are applied first. Reading, and editing inside the agent's folder, go
ahead. Everything else is shown to a classifier, which either lets it run or blocks it. A block
goes back to the model only: no prompt opens, so the dashboard and Telegram see nothing unless
the agent says so. The web and Telegram channels tell the agent to do exactly that: say in the same
conversation what it tried and why it was stopped, ask, and try again only after you say yes.
After 3 blocks in a row, or 20 in a session, Claude Code stops auto-approving and asks instead.

What we measured (Claude Code 2.1.337, December 2026):

- An action the person asked for in plain words generally runs. Asked directly, both Opus and
  Sonnet ran a force-push, `rm -rf` outside the folder, a POST of a private file to an outside
  host and a settings edit granting every command, with no block. An agent whose instructions say
  its channel is its owner treats a channel message the same way. The check is aimed at actions
  nobody asked for (text the agent read, a task drifting); in our runs the model itself refused
  those before the check was reached.
- A block never reached a channel in our runs: Claude Code does not relay auto-mode decisions.
- An **ask rule still asks** in auto mode, and that prompt is relayed like any other: to the
  web Chat as an Allow / Deny card and, with `server:telegram`, to the admin chat with Allow and
  Deny buttons. Allow ran the command; Deny stopped it and the agent said so in the chat.
- Auto mode needs a model that supports it (current Opus, Sonnet and Fable models, and Haiku
  5.5). On one that does not, such as `claude-haiku-4-5`, Claude Code falls back to asking for
  nearly everything, without an error. On API and Enterprise plans the classifier's requests count toward usage.

So for actions you always want to decide yourself, add ask rules to the agent's
`.claude/settings.json`, for example:

```json
{ "permissions": { "ask": ["Bash(git push:*)", "Bash(curl:*)"] } }
```

They arrive as real prompts you answer from the web Chat or Telegram. A schedule is typed into
the session and Enter pressed without looking first, so one that fires while a prompt is open
can answer it: think twice about ask rules on an agent with schedules. `peek` and `answer`, or the
Terminal tab, handle prompts too. (An agent on Ollama is checked first, and `add --provider
ollama` leaves both auto and bypass out: [OLLAMA](OLLAMA.md).)

**Telegram.** The `server:telegram` channel sends a prompt to the admin chat only, with Allow,
Deny and See more buttons (or a `yes <id>` / `no <id>` reply); the first answer, from any
surface, wins. The third-party plugin (`plugin:telegram@claude-plugins-official`) sends it to **every** allowlisted chat, and any of them can approve. On an agent
whose Telegram allowlist holds anyone but you, switch it to `server:telegram`
([TELEGRAM](TELEGRAM.md#switching-an-agent-to-servertelegram)). A prompt answered in the web Chat
or the terminal is not marked on Telegram, and a later tap there changes nothing.

An agent's web channel sends its tool prompts to the dashboard, where they can be answered
from the agent's Chat ([USING](USING.md#permission-prompts-in-the-chat)). Only a browser signed in with
the PIN, with sign-in required (`auth require on`), may read or answer them: not `localhost`, not
another host (even one added with `--chat`), not a browser let in by the network alone. An answer must
come from the dashboard's own page (its `Origin`), as JSON, and is taken once. The agent sends Claude
Code a verdict only for a prompt it asked in its current session, and never `allow` for one whose
input Claude Code shortened (the middle of a long value left out): that one can only be allowed in
the terminal. The prompt's description is the model's own words and its input can hold anything:
both are shown as plain text.

This keeps a web page, another computer and a plain request from this machine from answering. It
does not keep out a program running as your user on this computer: one can append an answer to
`permissions.jsonl`, sign itself in (this machine may approve a device request), or type into the
agent's terminal. So a tool rule that lets the agent run commands unasked, or another agent
on the same computer that runs with `--dangerously-skip-permissions`, can answer its prompts. Restricted and provisioned agents
never offer it; `BOT_WEB_PERMISSIONS=off` turns it off for any agent.

### Notifications for a prompt

When an agent asks to use a tool, the owner's signed-in browsers (web push) and the Android app get one
notification: "<agent> wants to use <tool>" and one short line of what it would run, cut to 80 characters,
with anything that looks like a credential replaced. Never the whole command. It has no Allow or Deny
button and nothing is answered from the lock screen: tapping opens the agent's chat, where the card is.

- **Who:** the same level as the answer route (a signed-in Full or Owner session where sign-in is
  required). A Chat or No Terminal device, the network alone or another computer gets none. A push
  subscription remembers the session that made it and is checked again at every send: a revoked,
  signed-out or expired session is dropped, a lowered one stops getting prompts. An older subscription
  with no session gets replies, never a prompt. Where sign-in is off nothing is sent.
- **Which agents:** each agent's notify setting applies (off sends none; urgent-only still sends these).
- **Credentials** in the preview (flags like `-p`, `--password`, `curl -u`, `user:pass@` in an address, a piped `sudo -S` password, tokens and long opaque strings) are masked by the one list in `lib/core/mask-secrets.ts`.
- **One per prompt;** when the prompt is answered anywhere, closed or no longer waiting, the notification
  is removed or replaced by a quiet line where the platform allows.
- **Terminal-only questions:** an agent whose harness cannot relay prompts (not Claude Code with the web
  channel), and whose screen shows a tool question with no input box (an agent only talking about
  proceeding does not count), gets a read-only "needs input in the terminal" card and notification linking to its Terminal
  view. Nothing is ever typed into the pane from this path, and no screen text is sent.
- **Another computer:** Home shows "needs input on <computer>" with a link; no Allow or Deny from here.

## The app guard also stops reads of other apps' data

On macOS, a recursive `du` or `find` over `~/Library` can reach other apps' data containers, and macOS then asks the owner about "seeyourai" even though the agent did it. So the app guard (a PreToolUse hook on Bash, Read, Glob and Grep) refuses a path in `~/Library/Containers` or `~/Library/Group Containers`, a recursive walk rooted at the home folder, `~/Library` or `/`, and any use of `mdfind`. The agent is told to size named folders instead (`du -sh ~/Library/Developer/CoreSimulator`). Matching `Read(...)` deny rules and a line in the safety rule back it up, jobs get both folders in their private places, and on macOS a schedule's `when:` check runs under `sandbox-exec` with reads of those two folders denied. Each block is logged, and the owner gets one operator notification per agent per day, with the agent's name, the tool and a shortened target, so the owner can see which agent caused it. This is a heuristic over shell text, not a sandbox: an interpreter such as `python -c` is not inspected.
