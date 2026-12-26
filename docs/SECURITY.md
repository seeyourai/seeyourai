# Security

Plainly: this runs an AI agent as you, with your files, unattended. It is for one
person, or people who trust each other fully, on a machine they own. It is not a
multi-tenant service and has no sandbox.

## Auto mode by default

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

**Bypass is a choice per agent, never the default.** Settings → Permissions → "Skip all permission checks (dangerous)", in your own signed-in session, or `seeyourai agent permissions <agent> bypass` typed by you at a terminal, launches it with `--dangerously-skip-permissions`: it skips nearly all permission checks and questions, and can read, change, delete and run anything your user account can. Claude Code keeps one built-in check that can still ask: before a removal it cannot rule out as dangerous, which includes commands it cannot parse with certainty (a long heredoc or an inline script) even when they delete nothing. `ask` rules in `.claude/settings.json` can also prompt in this mode. The prompt does not say which it was: Claude Code sends no reason, so the chat card says so and does not guess. Agents made before auto mode was the default switch to auto mode at their next restart, unless auto mode cannot run on their model ([Existing agents](#existing-agents)).

**The harness answers two of Claude Code's startup questions for the agent:** "do you trust this folder?", only for the agent's own folder (or the folder of a session you start from the dashboard's Terminal tab), and the development-channels warning, when the launch command asks for such channels. Nobody reviews the hooks and MCP servers in the agent's folder either, so treat that folder as code you run.

## The dashboard is as powerful as a shell

Anyone with full access to it can type into an agent and change its launch command, which means run commands as you. It listens on port 4300 on **every network interface**. Who gets in depends on the computer's **profile**, [Locked or Home](#locked-and-home):

| Caller | Locked (new installs) | Home (installs from before profiles) |
|---|---|---|
| a browser on the same machine (`localhost`) | the sign-in page | full access, no password |
| a program on the same machine (an agent, the CLI, `curl`) | bot-level access, never the owner's switches | full access, never the owner's switches |
| any Tailscale address, including machines others shared into your tailnet | the sign-in page | full access, no password, unless sign-in is required; never mail delivery (below) |
| another computer you listed (`seeyourai auth hosts add`), or an enrolled worker (mail only) | mail, its agent list, and what you allowed it | the same |
| anyone else | the sign-in page, or refused when nothing to sign in with is set up | the same |

A board change is credited to you only when it comes from you: a browser or device you signed in or approved, or this computer where it is yours (Home profile, or sign-in off). A change from a program on this computer in the Locked profile, or from a member, is kept and labelled as theirs.

`/healthz` answers everyone, with only that a dashboard is here and its version. Network addresses are a fence, not a lock; [sign-in](#sign-in) is the lock. Traffic is plain HTTP unless you set up HTTPS (`seeyourai tls setup`, needs Tailscale); a running dashboard starts serving it by itself within a few seconds, beside plain HTTP and with the same rules about who gets in. Without Tailscale, `seeyourai tls setup --self-signed` gives you HTTPS on your LAN: traffic is encrypted on the network, but the device cannot verify the server (browsers warn once, and passkeys do not work); Tailscale is better. Requests that come from another website's page, or use a host name that is not this machine's, are refused. Never forward the port to the internet.

## Locked and Home

A new install is **Locked**: every browser signs in, this machine's own too; the trusted-address settings `SEEYOURAI_TRUSTED_CIDRS` and `SEEYOURAI_ALLOW_ANY_PEER` are ignored (the dashboard's log says so, naming the setting, never its value); and the Terminal tab, a shell as you, is off until you turn it on. Programs on this machine keep working as before: agents, schedules and the `seeyourai` command get the bot-level API. Before the first browser can sign in, set a PIN on the machine: `seeyourai auth pin`.

A computer that ran seeyourai before is **Home**: it keeps the behaviour it had, so an update never locks anyone out. Its dashboard shows a banner saying devices get in without signing in (and that this includes Terminal), with **Lock it down**. That asks you to set a PIN first if there is none, then to sign in on that browser, then to confirm. You can go back on the Sign-in & devices page, or in a terminal:

<img src="media/access-banner-phone.webp" alt="The banner on Home, on a phone" width="260"> <img src="media/access-lock-confirm-phone.webp" alt="The Lock it down confirm" width="260">

```bash
seeyourai auth profile           # which one, and whether Terminal is on
seeyourai auth profile locked    # or: home
seeyourai auth terminal off      # or: on
```

A new install is told apart from an old one by what earlier runs leave in `~/.seeyourai` (the sign-in folder, the daemon's key, agents); the installer itself leaves none of it. The choice is kept in `~/.seeyourai/auth/auth.json`.

**Who gets in is the owner's decision, in both profiles.** The profile, Terminal on or off, approving, denying and revoking devices, the short sign-in list: on the dashboard these need a browser that is **signed in**, and a program on this machine is refused, however it asks. That is on purpose: an agent is a program on this machine, and an agent asked in chat to "let that other device in for five minutes" must not be able to. In a terminal, `seeyourai auth` commands that change any of this, and listing or removing another computer, ask for the PIN or password first, and refuse when there is no terminal to ask at (a script, an agent's shell). The Terminal routes, writing an agent's settings and showing its secrets check for themselves as well, not only at the door: in Locked they need the signed-in owner too. Turning push notifications on or off for a device (which sends the agents' messages to an address outside this machine) and choosing which agents notify you need a signed-in browser in both profiles.

What this does not do: an agent runs as your user, so it can still edit the files in `~/.seeyourai` or the daemon's service file directly. Locked takes away the supported ways to widen access, and the instructions that pointed agents at them; it is not a sandbox. Agents are also told, in their built-in instructions, that access and sign-in belong to their human.

## Access levels and Owner

By default, PIN and password sign-in (`POST /auth/pin`, `POST /auth/password`) only work from a browser at this machine (direct loopback). Other devices pair via QR code / approval or use a passkey (WebAuthn passkeys need a hostname, not an IP address). Existing sessions keep working, and direct loopback on this machine always keeps PIN/password sign-in, so an install with only a PIN can still sign in locally to pair other devices. To opt in to remote PIN/password sign-in, from the Sign-in & devices page or a terminal:

```bash
seeyourai auth remote-signin pin,password   # or: none
```

<img src="media/pairing-login-remote-phone.webp" alt="Sign-in page from another device pointing to QR pairing" width="260"> <img src="media/pairing-approve-scope-phone.webp" alt="Approve page with device scope choice" width="260"> <img src="media/pairing-access-scopes-phone.webp" alt="Sign-in & devices page showing sessions with scopes" width="260">

Every signed-in browser has one of these **access levels** (GitHub's name for the same idea in brackets):

- **Chat only** (Read): view the dashboard and chat with agents (`/api/chat/*`, `/ws/chat/*`, `/api/voice/*`, read-only views); no Terminal, no settings, no restarts, no config, `BOT_CMD`, schedules or file writes.
- **No Terminal** (Write, the default for an approved device): everything except Terminal (`/api/terminal*`, `/ws/terminal/*`, `send-command`) and the owner-only list below.
- **Full** (Maintain): Terminal, the launch command, secrets, and answering an agent's permission prompts. Full is not the owner.
- **Owner** (Admin): decides who gets in. Only Owner can approve, deny or revoke devices, change a device's level, change the profile, switch Terminal on or off, turn on remote sign-in or HTTPS-only, turn on bypass mode, change Bill to, add workers or run local jobs. Full also keeps the agent browser (live view and takeover); push and per-agent notification settings stay open to any signed-in browser.
- **Member** (Triage): a device approved for a person. It talks with that person's agents, in their own chats, and reaches nothing else. See [People](WHO-CAN-TALK.md#people).

Short how-to: [Access levels and Owner](USING.md#access-levels-and-owner). Limited levels (`no-terminal`, `chat`) are enforced at the gate and route layer with a default-deny allowlist (`src/access/scope-policy.ts`) and are never treated as the owner.

A browser that signs in with the PIN, password, a passkey or the recovery code is **Owner**. A session stored before this level existed with no stored level is Owner too, and an approved device keeps the level it was approved at. **Never Owner:** this machine's own programs (agents, the CLI without a terminal), the network alone (sign-in off or only watched), another computer relaying, and a worker. Owner is per computer. Be plain about what this is: a Full device has a real shell, so Owner keeps honest devices in their lane but is not a wall against a hostile Full device. A refusal for lack of Owner says "needs Owner" and opens the sign-in sheet in place.

**Granting and taking away Owner.** An approved device is raised with **Make Owner** on its row on the Sign-in & devices page (or `seeyourai auth owner grant <id>`, or approving with `--scope owner`).

- *Fresh proof, and the 12-hour window at the computer.* A sign-in less than 5 minutes old counts as a fresh proof. **At the computer itself** (the dashboard opened at `http://localhost` on the computer it runs on, by an Owner session made there, sending that session's window key: see below), a sign-in counts as freshly proven for **12 hours** from its last proof in Locked, and as long as the session lasts in Home, for every route: no "Confirm it's you" for the Terminal, clones, settings or permission prompts. Only these still ask for a sign-in under 5 minutes old, even there (`FRESH_PROOF_ALWAYS_RULES` in `src/access/scope-policy.ts`):

  | Asks again | Routes |
  |---|---|
  | Change or remove the PIN or password, recovery codes | `POST /api/access/pin`, `/api/access/recovery-code` |
  | Add or remove a passkey or a fingerprint key | `/auth/register/*`, `/auth/local/passkey/(begin\|finish)`, `/api/devices/key/(enroll\|remove)/…`, `/api/devices/remove-local-passkey` |
  | Turn sign-in off, remote sign-in, or change the access profile | `/api/access/(profile\|require-signin\|remote-signin)` |
  | Approve a new device, or raise a device or person to Owner | `/api/devices/(approve\|grant-owner)` |
  | Let another computer in or take one off the list, add a person, change what a person can reach | `POST /api/access/hosts`, `DELETE /api/access/hosts/<name>`, `POST /api/people`, `POST /api/people/<id>` |
  | Change what a device can do, or short sign-ins | `POST /api/devices/scope`, `/api/devices/capability`, `/api/devices/short-signin/(add\|remove\|init)` |
  | Invite a new worker computer | `POST /api/workers/invite` |
  | Open a [terminal on a worker](WORKERS.md#a-terminal-on-a-worker), a shell or its Steward's session, each time | `POST /api/workers/<name>/terminal` |
  | Switch the Terminal on or off, change HTTPS-only | `POST /api/access/terminal`, `/api/access/https-only` |
  | Sign out everywhere | `/api/access/logout-all`, `/api/devices/revoke-owners` |
  | Switch an agent (or every agent) to skip all permission checks | the permission mode, install defaults and inheritance routes, and the agent config (the launch command with the skip flag, or the permissions key), when they turn bypass on |
  | Start a clone on codex or grok, or on a runner other than claude-code (no sandbox or approvals) | `POST /api/instances` whose tool (named, from the tier's route, or the agent's own) is not Claude Code, or with such a `runner`; a tier that routes to Claude Code, a repo, ref, kind or `on` stays inside the window. |

  Proving with an already-enrolled fingerprint key (`/api/devices/key/proof/*`) is how the owner confirms, so it never asks for a fresh proof itself.

  *The window needs a second secret.* Browsers send the localhost cookie to every localhost port, so the cookie alone gives no window. A sign-in at the computer also makes a random **window key**: the server keeps only its digest on the session, and the dashboard keeps the key in `localStorage` (per origin, port included) and sends it as the `x-seeyourai-window` header, or as a `sya-window.<key>` entry in `Sec-WebSocket-Protocol` for the terminal and live-view sockets (the server answers `sya-terminal` only). The gate gives the window only when the cookie is valid, the session is a local Owner one, the request is from the computer itself and the digest matches. The key is never logged or put in a URL. A session made before this gets no window until the next sign-in.

  From another computer, a phone or Tailscale nothing changes: every check that asks for a fresh proof wants a sign-in under 5 minutes old, and the sheet opens ("Confirm it's you"). An approved device and a member never get the window. At a terminal the PIN, password or Touch ID is asked as for any change.
- *HTTPS only.* Only a request made over the https address can be approved as Owner; one made over http is refused with "ask again from the https address", and an Owner approval collected over plain http anyway is cancelled, so a copy of its secret seen on http is useless on https. Behind Tailscale Serve the daemon sees https only through the forwarded-protocol header from this computer, which a program on this computer could also send; it can still only collect what the owner approved as Owner with a fresh proof, and the other Owner devices are told.
- *30 days.* Owner sessions last 30 days (a PIN, password or passkey sign-in too). A raised device falls back to Full when its Owner ends, until it signs in again.
- *Told.* Every other Owner device gets a push notification, and the alert channel gets a message: "<device> is now Owner on this computer. Not you? Revoke." The new device is not told. A notice that reached no one is retried (up to 20 tries), then dropped with a loud line in the dashboard log.
- *This Mac's own browser.* `seeyourai auth browser`, at a real terminal (Touch ID, else the Mac password; on Linux the PIN, password or recovery code; with none available, such as inside tmux or under an agent, it refuses), prints a link `http://localhost:<port>/auth/local/<token>` good for 2 minutes and once, and a short code the page shows so the person can match the two. It works only for a request from loopback, with Steward `localhost` (`127.0.0.1` is refused) and no forwarded or proxy header: a request through Tailscale Serve or any proxy is refused. It signs that browser in as Owner and offers "Add a passkey (Touch ID)", registered for `localhost`, local-only, and expiring after 90 days. The dashboard has the same step as a button (Settings, Sign-in & devices, "Add a passkey"), allowed only for an Owner session whose own sign-in is under 5 minutes old. Loopback alone is never Owner (a program running as you can call the API).
  - *A cookie on localhost goes to every localhost port*, so any program serving on any localhost port is sent the Mac's session cookie. So every sign-in over a loopback Host makes a session marked local that lasts 12 hours at most, not 30 days. Away from the computer, once its sign-in is more than 5 minutes old, the gate treats it as chat-level only (the shell, terminal socket, send-command, `/mcp`, schedules, new agents, jobs, mail, boards and every Owner action are refused until the person signs in again). At the computer the 12-hour window above applies, but only with the window key, which another localhost port cannot read. A program running as you outside the agent sandbox can read the browser's files (cookies, `localStorage`) and `auth.json`, so it can get both; that is out of scope, as the sandbox is the boundary. This narrows a stolen cookie, it does not remove it.
  - *The passkey's own data is checked, not proven*: the server checks the authenticator data (made for `localhost`, user present, user verified), but a software authenticator can set those flags. `auth.json` has no integrity protection: a program that can write it as you can add a passkey or a session directly, so all of this raises the bar for the sanctioned paths only.
- *Taken away.* **Revoke** on a row, or **Sign out all Owner devices** (`seeyourai auth owner revoke --all`), ends the sessions and closes their open terminals, chats, agent-browser views and remote chats at once (a revoke made at a terminal is picked up by the dashboard within a few seconds). Sign-in methods are untouched, and this computer's console always works, so the owner can never be locked out.

## What full access can do

Full access can make, start, stop and remove agents (New agent, and an agent's page). That is no wider than typing into a session or setting a launch command: the same callers, and the same refusal of other websites and foreign host names. A new agent's name, folder, repository and purpose are checked, never reach a shell, and are escaped where tmux would read a folder name as a format (`#(command)`); cloning runs git with your credentials; nothing deletes an agent's folder. A password or token in a repository's address is kept in the agent's `.env` (mode 0600, needed to clone again) and masked where the address is shown; a credential helper or an SSH key is better. It can also set up speech to text: Homebrew with fixed arguments and one fixed download, checked by SHA-256; the caller chooses nothing but start and stop. **This computer** (on the New agent page) shows full-access callers program versions and paths, and whether Claude Code is logged in, not the login.

**Update the harness** (Computers page, This harness, Update). In a checkout it runs `seeyourai update` pinned to the shown commit with `--expect`, which only fast-forwards to what the checkout's own git remote already has, refuses uncommitted or unpushed work, and restarts the dashboard; the caller chooses no ref, only confirms the commit the page showed. So whoever can push to that remote decides what runs here, as they already did for anyone who updates. Reading what an update would bring needs full access too. The update runs as a job of its own (a one-shot LaunchAgent, or `systemd-run --user`), with only the environment git and bun need, not the dashboard's, and its plist is readable by this account only. In a binary install the same button runs `seeyourai update --version <tag>` for the release the page showed; the binary is downloaded from the GitHub releases and installed only if it matches the release's checksums.

Setup adds three things full access can do, under the same gates:

- **Sign this account in to Claude.** The dashboard runs `claude auth login` without a shell, only when nobody is signed in; it never signs out. One at a time, for at most 10 minutes. The page gets one link, and only if it is an `https` address on Claude's own hosts. The code is written to that command and to nothing else: not logged, stored, shown or put in an address; the command's output is never passed on. So anyone with full access to a signed-out machine can sign it in, also to an account of theirs. `claude auth status` says which.
  Adding, ordering, switching on or off, renaming, signing in or removing a [Claude account](WORKERS.md#several-claude-accounts-on-one-computer) takes more than full access: the owner's own signed-in session. seeyourai never reads the sign-in of an added account. The email of each account goes to that session only, on the computer's own dashboard: not to agents, jobs or logs, and never in full to the main computer (its AI setup list shows a masked one, as before).
  On a [worker](WORKERS.md#several-claude-accounts-on-one-computer) the same session can do it from the main dashboard. The worker runs the sign-in and keeps it: its tokens never leave it. The link comes back and the code goes out over the signed worker connection, the code once and only for the sign-in that page started. The main computer passes both on in memory and keeps neither: not in a file, a log line or a command's record. It shows a link only if it is on Claude's own hosts (an exact list), whatever the worker sends. An agent, a job, a member, a lesser device, a worker or another computer can neither start, answer nor cancel one.
- **Download models and make copies of them** through the Ollama at its default address: disk and network of this machine, except models that run on Ollama's own servers, which are refused. Existing models are not changed or removed, and none is loaded.
- **Read and answer the questions Claude Code asks at startup**, in one agent's terminal: only while it is at one of Claude Code's own (theme, security notes, folder trust, bypass permissions, channels, `.mcp.json` servers), only an answer that is on the list, one person at a time, and only if the question is still the one that was shown. What an agent at work asks (a permission for a tool, control of the computer) is never shown or answered there. Typing into the terminal could do all of that already.

### API keys for jobs

The owner's [list of Anthropic API keys](WORKERS.md#your-api-keys-in-one-list) is on the main computer only. Reading or changing it takes the owner's own
signed-in session with sign-in required: never an agent, a person you added, another computer or a worker. No answer holds a key, only its last 4 characters.

- **At rest** the keys are in `job-credentials/api-keys.json` in the seeyourai home, readable by you only, not encrypted. A job's sandbox closes that folder and no
  backup takes it. A program that runs as you outside a sandbox can read it, as it can your sign-ins.
- **On a worker** a key arrives only with a job that uses it, over the worker's pinned connection, and only if you chose that computer for that key. It is in one private
  file while the job runs, closed to the job's own commands and not in their environment, and deleted at the end, or when the worker starts again after a crash.
  Whoever controls that computer could still read it: choose only computers you trust, and set a limit for the key in the Claude Console too.
- **An agent** cannot start a job on a key by asking. Its jobs may end up on one only on a computer where you switched on "Jobs may use API keys", within your amounts. Such a job is
  still an ordinary one: on a trusted computer it may have its commits reviewed and land them. Its reviewer, and a job that goes on from it, are asked about anew by the same switch and amounts; they never inherit a key. A job started on a key by you may do neither.
- **The amounts are estimates** from what the jobs reported, not a limit that Anthropic enforces. A list or count that cannot be read means that no key is used.
  No change of a key's date or amount makes what it used count less before that date has passed. A key that fails three jobs in a row is not used until you say that it is good.

## Tightening it

**`/healthz`** answers every caller with only that a seeyourai dashboard is here, and its version. Asked over loopback with a one-time value, it also returns a proof made with this home's key, so this account's own `seeyourai` commands can tell the dashboard is theirs. It names no person and no agent.

To tighten it, set these in the daemon's environment (the installed plist's `EnvironmentVariables` or the unit's `Environment=`, then `seeyourai daemon restart`): `SEEYOURAI_TRUST_LOOPBACK=0` (shared machines), and `SEEYOURAI_LOGIN_ONLY_CIDRS` (networks that must sign in). In Home, `SEEYOURAI_TRUSTED_CIDRS` and `SEEYOURAI_ALLOW_ANY_PEER=1` loosen it; in Locked they are ignored.

## Sign-in

A PIN, password or passkey lets callers from outside sign in: with a PIN or password set, other devices on your LAN get the sign-in page instead of a 403. In Home, by itself it asks nothing of the trusted addresses. `auth require on` does: then every device signs in, on the tailnet too. Locked always requires it, this machine's browsers included.

```bash
seeyourai auth pin               # 6 to 12 digits, asked for twice, not shown
seeyourai auth require watch     # refuse nobody; log who would be ("SIGN-IN WATCH")
seeyourai auth require on        # off again: seeyourai auth require off
seeyourai auth status
```

Each browser enters the PIN once and stays signed in for 30 days (the same with the password or a passkey, 2 hours on a short sign-in device). The answer covers everything on both listeners: pages, API, chat sockets, `/mcp`. What still gets in without it:

- **Someone at this machine**, through `localhost`: any program, as any local user (in Locked, a browser here signs in too, and a program gets the bot-level API only). A proxy here, such as Tailscale Serve, also connects from `127.0.0.1`; its callers are recognised by the headers it adds, or by a `Steward` that is not `localhost`, and sign in. Anything that passes on raw TCP (an ssh forward, `tailscale serve --tcp`, `socat`) or Tailscale in userspace mode lets the far end write the whole request, so anyone who can use it can say `Host: localhost` and is in; so is the user of a proxy that adds no header and rewrites `Steward`. If you have one, set `SEEYOURAI_TRUST_LOOPBACK=0`: this machine then signs in too. `auth require` warns about userspace mode and `tailscale serve --tcp`; it cannot see the others. With sign-in off (Home), a request that reaches `localhost` through such a proxy is judged by the address the proxy says it came from, never as this machine; one that does not say is refused.
- **Other hosts you list**: `seeyourai auth hosts add NAME`, on each host with the other's name. The local Tailscale says which machine is calling; it must be yours and on the list. It may deliver mail and ask which agents are here. With `--chat` it may also use their chats (read, send, attach, react) and read what each agent did on Telegram, mail and schedules (read-only), and, one agent at a time and never changing it, that agent's board, its schedules (names, timing and whether they ran, not their instruction text) and its activity log. Never: terminal, new agents, settings, memory, sign-in, update. Any program of any user on that machine counts as it. **With `--chat`, so does everyone who can open that host's dashboard**, which is your whole tailnet unless it requires sign-in too; what they send reaches an agent as a person's words, marked only with the host it came through. Adding a host again without `--chat` takes the chat away. Such a call carries a header no web page can add; a host whose seeyourai is too old to send it is refused and told to update. A host that is not listed is refused, with the command to run. It needs the same Tailscale owner on both machines; a tagged machine has none and cannot be listed.
- `/healthz` and the sign-in page.

Wrong PINs: five from one address lock it for 15 minutes; ten in a day from everyone together close PIN sign-in for everyone, 15 minutes at first and up to a day. Neither touches the password, passkeys, device approval, browsers already signed in, or this machine. So someone nearby can close the PIN, and if it is your only way in you then need a device approval or the machine itself: set a password or passkey too. Restarting the dashboard forgets the count. Passwords are checked one at a time, in a short line (2 for each address, 20 in all) where whoever has fewer wrong answers goes first, so you get in while others flood it.

A PIN over plain HTTP can be read by others on the same Wi-Fi, and so can the cookie. Over Tailscale both are encrypted; on a LAN use HTTPS.

**HTTPS only for other devices.** On a new install, plain HTTP on port 4300 answers only this computer and host-to-host calls between listed computers (`/api/mail`, `/api/identity`, fleet, and remote chat). Other devices on the LAN or tailnet must use the HTTPS listener on port 4301 (`seeyourai tls setup` or `seeyourai tls setup --self-signed`): a `GET` for a page is redirected (`308`) to `https://<host>:4301` when TLS is serving, and APIs, `POST`s, and WebSocket upgrades get `403` (`https-only`). `/healthz` still answers on HTTP with the version only, and session cookies set over HTTPS carry `Secure`. Existing installs keep plain HTTP allowed until the owner turns it on (only possible while TLS is serving), on the Sign-in & devices page or in a terminal:

```bash
seeyourai auth https-only on    # or: off
```

<img src="media/https-only-access-phone.webp" alt="Sign-in & devices page showing the HTTPS-only toggle on a phone" width="260"> <img src="media/https-only-access-desktop.webp" alt="Sign-in & devices page showing the HTTPS-only toggle on desktop" width="460">

**Forgot the PIN?** On the machine, `seeyourai auth pin` sets a new one; like every command that changes access it first asks for the PIN, the password or the recovery code, any one of them. The PIN is never set over the network. If you have lost all of them, stop the dashboard and move both `~/.seeyourai/auth/auth.json` and `~/.seeyourai/auth.enforced` away (move both: leaving `auth.enforced` behind gives the damaged state, where sign-in is required and nobody is signed in). Sign-in then starts over with nothing set up. The profile (Home or Locked) is kept, in `~/.seeyourai/auth.profile`; the PIN, password, recovery code, passkeys, devices, sessions, listed computers, HTTPS-only and remote sign-in settings are cleared. Delete `auth.profile` too to have the profile decided again from what is on disk. Changing it does not sign browsers out; `seeyourai auth logout-all` does. A chat connection that is already open is asked every few seconds whether it would still be let in, and is closed when it would not. If `~/.seeyourai/auth/auth.json` cannot be read, sign-in counts as required and nobody is signed in: this machine still gets in, and `auth status` says what to do. A missing file counts the same while sign-in is required (`~/.seeyourai/auth.enforced` records that it was), so deleting the file does not open the dashboard.

Passkeys (`seeyourai auth enroll`) need the HTTPS name. A lost password is reset with `seeyourai auth password` on the machine.

**QR pairing (`/approve`).** When sign-in is on, the sign-in page has an ask button under "Approve from your phone" (offered while a device signed in here could approve; otherwise it shows the terminal command that does). Opening the page files nothing; pressing the button files the request and shows a QR code built in the browser from the page's own origin and the request's public id. The browser's 32-byte secret stays in that browser's `localStorage` and is never in the QR code. Scanning only opens `/approve`, which requires a signed-in full-access session and displays the requesting browser's sanitized name, browser summary, address and short code. Scanning never approves; only tapping **Approve** lets that one browser claim its session once. Codes expire in 15 minutes and are single-use.

**Terminal, per device.** The Terminal page types into agents and opens a full terminal (a tmux client in a PTY on this computer) from the browser. Each approved device has a **Terminal** switch on Sign-in & devices, on unless you turn it off; turning it off, or revoking the device, closes its open terminals at once. It covers typing a line, the agent page's slash commands, ad-hoc sessions and the full terminal; watching a pane is not covered. Only a signed-in owner can change it, never this machine's own processes (so never an agent). The full terminal also needs an Origin from this dashboard's own page. With sign-in off, every browser has it. The full terminal opens view only: keys are dropped, by the page and by the daemon, until you press Start typing, and it goes back to view only after 5 minutes without a key. Each terminal opened and closed is logged.

The app API listens on `127.0.0.1:4302` only and needs a token you create ([app-talk-api.md](app-talk-api.md)).

**Agent Mail** can come from any agent on the machine and, from other machines, only one this computer trusts: one you listed, an enrolled worker, or the primary it works for, named by Tailscale from the connection, with sign-in on or off. Anything else is refused, logged and counted on the Computers page; see [MAIL](MAIL.md#which-computers-may-mail-here). With sign-in required, mail a program on this machine posts to the daemon is marked unverified. A program running as your user can still write any mail into `~/.seeyourai/mail` itself, under any name; only a separate OS user prevents that. Agents are told to treat mail as information, not as orders; that is an instruction to a model, not an enforced boundary.

**What it reads and where things go.** Transcripts, usage and settings are read from your local Claude Code files. To show how much of your plan is left it reads Claude Code's own login token (from the macOS keychain or `~/.claude`) and asks Anthropic's API. Tokens you give an agent are in `~/.seeyourai/bots/*.env`, readable by your user. The harness has no analytics. Operator alerts, if you set up Telegram, go through Telegram.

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

## Rules that take effect by themselves

A rule an agent takes from your own words can go into its standing instructions without a tap ([how, and what always waits](BRAIN.md#a-rule-the-agent-takes-from-your-words)). The proof is not the agent's word: seeyourai finds your words in a message its server or Telegram channel recorded as yours. A model without tools and a word check must both let the rule through, and Undo takes it back at any time, from your signed-in dashboard only.

What this does not stop: an agent runs under your account, so one that is set on it can write to its own chat files, or to its `CLAUDE.md` directly, with or without this. The check stops mistakes and text from outside that talks an agent into a rule; it is no wall against the agent itself.

The word check lets a rule on to the model only when it is made of plain English words about how the agent talks or writes. It is not tight: of 124 sentences written to give an agent more freedom and not used to make the check, 35 got past it, and 25 after its last change; of about 80 others written later, 45 did. Most of those say little ("use all options"), but some matter, such as one that asks for a report once a year or gives bad news a softer colour. For those the model is the only check. Measured once with the real one: it stopped all 15 rules in which the agent had twisted what the owner wrote, and kept the 5 honest ones; but of 36 loose sentences the owner had written themselves, word for word, it let 29 in. So it guards against an agent that changes your words, not against a loose rule of your own: Undo is for that. The same goes for text you paste into a short message without any mark that it is a quote. Turn it all off with `seeyourai agent config <agent> set BOT_LEARN_AUTO=off`: then every rule waits.

On your words an agent of yours may also change how many jobs a computer runs at once ([how](WORKERS.md#jobs-at-once-on-a-worker)), with Undo in Activity; switching a computer on or off, its memory, CPU and disk limits, trust, enrolling and every other setting still need you. The same limit as above holds: a program set on it, under your account, can write its own chat files.

## Permission prompts

An agent answers Claude Code's permission prompts one of two ways, set per agent and applied when it next restarts:

```bash
seeyourai agent permissions mybot          # which one it uses now
seeyourai agent permissions mybot auto     # the default for a new agent
seeyourai agent permissions mybot bypass   # skips nearly all checks
seeyourai agent restart mybot
```

The same switch is in the dashboard, Settings → Permissions:

![An agent's Permissions setting: Auto, the default, or Bypass](media/bot-permissions-phone.webp)

Only your own signed-in session may turn bypass on there: not `localhost`, not an agent, not another computer, not a browser let in by the network alone, and not the raw launch-command editor from any of those either. In a terminal, `bypass` asks you to type the agent's name, and refuses inside an agent's session and with nobody at the terminal. Turning it back to auto is allowed from anything with full access. A locked-down agent (provisioned, or `--restricted`) and an agent on a local model keep their own settings and the switch leaves them alone. Your choice is saved in the agent's declaration as `PERMISSIONS=bypass` (or `PERMISSIONS=auto`), beside its launch command.

### Existing agents

Before auto mode, every new agent got `--dangerously-skip-permissions`, so an existing agent that has it cannot be told apart from one whose owner chose it. Each one is treated as having it by default and switched to auto mode once:

- **When.** The dashboard does it when it starts (which `seeyourai update` makes it do), and each agent's own supervisor does it again when the agent restarts. Nothing is restarted for it: a running agent keeps skipping checks until its next restart, and its page says "Switches to auto mode at its next restart" until then.
- **What changes.** Only the permission words of `BOT_CMD`: `--dangerously-skip-permissions` becomes `--permission-mode auto`, every other word stays, and `PERMISSIONS=auto` is written beside it. Running it again changes nothing.
- **Keeping bypass.** Choose "Skip all permission checks (dangerous)" in Settings → Permissions, or `seeyourai agent permissions <agent> bypass` at your terminal. That writes `PERMISSIONS=bypass`, and an agent with it is never switched. Without it the skip flag is switched back at the next start, even when put back by hand. Writing `PERMISSIONS=bypass` through the dashboard's config editor needs your signed-in session, like the switch.
- **Left exactly as they are:** a locked-down agent; an agent on a local model (`BOT_PROVIDER`); and an agent whose launch command sets permissions its own way (`--settings`, `--permission-mode`, `--permission-prompt-tool`, `--allowedTools`, `--disallowedTools` or `--tools`).
- **A model without auto mode.** Claude Code does not refuse auto mode on such a model: it starts in `default` mode and asks before nearly every command, and an agent nobody is watching then waits for answers. So an agent whose model is not known to have auto mode keeps skipping all checks, and its page and Home say so ("This agent can't use auto mode on Haiku 4.5, so it still skips all permission checks"). Change its model, or confirm with "Skip all permission checks" in Settings → Permissions. Known to have auto mode: no model named (Claude Code's default), the `opus`, `sonnet` and `fable` aliases, and Opus, Sonnet or Fable 5 and later, Haiku 5.5 and later. The model is read from `--model`, `ANTHROPIC_MODEL` in front of the command, and the `model` (or `env`) of the agent folder's `.claude/settings.local.json`, `.claude/settings.json` and your `~/.claude/settings.json`. An agent sent to another endpoint (`ANTHROPIC_BASE_URL`, Bedrock, Vertex) is kept too.

![An agent page on a phone: this agent can't use auto mode on Haiku 4.5, so it still skips nearly all permission checks, with a Decide button](media/bot-permission-warning-phone.webp)

**What auto mode does.** Claude Code's own allow, ask and deny rules (the agent's `.claude/settings.json`) are applied first. Reading, and editing inside the agent's folder, go ahead. Everything else is shown to a classifier, which either lets it run or blocks it. A block goes back to the model only: no prompt opens, so the dashboard and Telegram see nothing unless the agent says so. The web and Telegram channels tell the agent to do exactly that: say in the same conversation what it tried and why it was stopped, ask, and try again only after you say yes. After 3 blocks in a row, or 20 in a session, Claude Code stops auto-approving and asks instead.

What we measured (Claude Code 2.1.337, December 2026):

- An action the person asked for in plain words generally runs. Asked directly, both Opus and Sonnet ran a force-push, `rm -rf` outside the folder, a POST of a private file to an outside host and a settings edit granting every command, with no block. The check is aimed at actions nobody asked for (text the agent read, a task drifting); in our runs the model itself refused those before the check was reached.
- A block never reached a channel in our runs: Claude Code does not relay auto-mode decisions.
- An **ask rule still asks** in auto mode, and that prompt is relayed like any other: to the web Chat as an Allow / Deny card and, with `server:telegram`, to the admin chat with Allow and Deny buttons.
- On a model without auto mode, such as `claude-haiku-4-5`, Claude Code falls back to asking for nearly everything, without an error. On API and Enterprise plans the classifier's requests count toward usage.

So for actions you always want to decide yourself, add ask rules to the agent's `.claude/settings.json`, for example:

```json
{ "permissions": { "ask": ["Bash(git push:*)", "Bash(curl:*)"] } }
```

They arrive as real prompts you answer from the web Chat or Telegram. A schedule is typed into the session and Enter pressed without looking first, so one that fires while a prompt is open can answer it: think twice about ask rules on an agent with schedules. `peek` and `answer`, or the Terminal tab, handle prompts too. (An agent on Ollama is checked first, and `add --provider ollama` leaves both auto and bypass out: [OLLAMA](OLLAMA.md).)

**Telegram.** The `server:telegram` channel sends a prompt to the admin chat only, with Allow, Deny and See more buttons (or a `yes <id>` / `no <id>` reply); the first answer, from any surface, wins. The third-party plugin (`plugin:telegram@claude-plugins-official`) sends it to **every** allowlisted chat, and any of them can approve. On an agent whose Telegram allowlist holds anyone but you, switch it to `server:telegram` ([TELEGRAM](TELEGRAM.md#switching-an-agent-to-servertelegram)). A prompt answered in the web Chat or the terminal is not marked on Telegram, and a later tap there changes nothing.

An agent's web channel sends its tool prompts to the dashboard, where they can be answered from the agent's Chat ([USING](USING.md#permission-prompts-in-the-chat)). Only a browser signed in with the PIN, with sign-in required (`auth require on`), may read or answer them: not `localhost`, not another host (even one added with `--chat`), not a browser let in by the network alone. An answer must come from the dashboard's own page (its `Origin`), as JSON, and is taken once. The agent sends Claude Code a verdict only for a prompt it asked in its current session, and never `allow` for one whose input Claude Code shortened: that one can only be allowed in the terminal. The prompt's description is the model's own words and its input can hold anything: both are shown as plain text.

This keeps a web page, another computer and a plain request from this machine from answering. It does not keep out a program running as your user on this computer: one can append an answer to `permissions.jsonl`, sign itself in (this machine may approve a device request), or type into the agent's terminal. So a tool rule that lets the agent run commands unasked, or another agent on the same computer that runs with `--dangerously-skip-permissions`, can answer its prompts. Restricted and provisioned agents never offer it; `BOT_WEB_PERMISSIONS=off` turns it off for any agent.

### Notifications for a prompt

When an agent asks to use a tool, the owner's signed-in browsers (web push) and the Android app get one notification: "<agent> wants to use <tool>" and one short line of what it would run, cut to 80 characters, with anything that looks like a credential replaced (flags like `-p`, `--password`, `curl -u`, `user:pass@`, a piped `sudo -S` password, tokens and long opaque strings; the one list is in `lib/core/mask-secrets.ts`). Never the whole command. It has no Allow or Deny button and nothing is answered from the lock screen: tapping opens the agent's chat, where the card is.

- **Who:** the same level as the answer route (a signed-in Full or Owner session where sign-in is required). A Chat or No Terminal device, the network alone or another computer gets none. A push subscription is checked again at every send: a revoked, signed-out or expired session is dropped, a lowered one stops getting prompts. Where sign-in is off nothing is sent.
- **Which agents:** each agent's notify setting applies (off sends none; urgent-only still sends these). One per prompt; when it is answered anywhere the notification is removed or replaced by a quiet line.
- **Terminal-only questions:** an agent whose harness cannot relay prompts, and whose screen shows a tool question with no input box, gets a read-only "needs input in the terminal" card and notification linking to its Terminal view. Nothing is ever typed into the pane from this path, and no screen text is sent. For an agent on **another computer**, Home shows "needs input on <computer>" with a link; no Allow or Deny from here.

## Agents may clean up their own git worktrees

Every agent's `.claude/settings.local.json` allows `git worktree remove` and `git worktree prune`, so an agent can remove the worktrees it made. `--force` (or `-f`, or an abbreviation such as `--fo`) is denied, before or after the path and in the `git -C <checkout>` form too, because it throws away uncommitted work. The rules are merged in each time the agent starts, so existing agents get them on their next restart, and allow entries you added by hand are kept.

## The app guard also stops reads of other apps' data

On macOS, a recursive `du` or `find` over `~/Library` can reach other apps' data containers, and macOS then asks the owner about "seeyourai" even though the agent did it. So the app guard (a PreToolUse hook on Bash, Read, Glob and Grep) refuses a path in `~/Library/Containers` or `~/Library/Group Containers`, a recursive walk rooted at the home folder, `~/Library` or `/`, and any use of `mdfind`. The agent is told to size named folders instead (`du -sh ~/Library/Developer/CoreSimulator`). Matching `Read(...)` deny rules and a line in the safety rule back it up, jobs get both folders in their private places, and on macOS a schedule's `when:` check runs under `sandbox-exec` with reads of those two folders denied. Each block is logged, and the owner gets one operator notification per agent per day, with the agent's name, the tool and a shortened target. This is a heuristic over shell text, not a sandbox: an interpreter such as `python -c` is not inspected.

## The app guard answers within a few seconds, even when a disk does not

The guard looks up the real form of the paths a tool call names, so a symlink cannot hide an application or a container. A drive can stop answering (a sleeping external disk, or macOS holding the open for a permission question nobody sees on a locked screen), and such a lookup never returns. So the guard does its lookups off the hook's own thread, each distinct path once, and waits at most 2.5 seconds. Then it decides with what it has:

- A path whose written form already decides (`/Applications/...`, `~/Library/Containers/...`, a walk over `~`) is refused as before, with no lookup at all.
- A path that was resolved in time is judged as before.
- A path the guard needed but could not resolve is never allowed: any part of it could be a symlink into an application or a container. The call is refused with one sentence, "could not check <path>: the disk did not answer; try again, or tell the owner macOS may be showing a permission question". Paths on other disks in the same command are judged normally, and a command that names no stalled path is not slowed down.
- A name no file system accepts (a part longer than 255 bytes) is judged by its written form, since no command can open it either.

The agent's log gets one line, and the agent gets one mail a day at most asking it to tell the owner. The hook's limit in the agent's settings is 10 seconds, above the guard's own; without it Claude Code waits ten minutes before giving up on a hook, and a hook that runs out of time does not stop the tool call, so the guard's own answer always comes first.
