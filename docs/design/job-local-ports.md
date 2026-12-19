# Local ports for jobs: letting a UI build look at its own work

Status: the macOS part of recommendation 2 is built in its **socket form only**: the preview sidecar (b), listening on one Unix
socket (c), for a repo job on a trusted computer, never on outside input (`src/lib/jobs/preview-sidecar.ts`, `preview-route.ts`,
the `preview` option of `egress-proxy.ts`, the `listen` rule of `job-sandbox.ts`; how to use it is in docs/WORKERS.md, "A preview
of the job's own work"). Not yet checked live in a real job on a real worker (the test plan below is still to run). Not built
yet: the `preview` job tool (restart, logs: the sidecar restarts itself and writes its own log the job can read), the owner's
`job run --preview`, a second port for hot reload, the bind-refusal hint, and the throwaway test dashboard as its first user
(that dashboard does not exist yet). Linux (a) and the upstream ask (4) are unchanged. Security-sensitive: changes here need a
second review.

**The TCP form is rejected.** Seatbelt's `(allow network-bind network-inbound (local ip "localhost:P"))` does not pin the bind
address: in a live check under `sandbox-exec`, binding `0.0.0.0:P`, `::P` and the computer's LAN address on `P` all succeeded,
and a client on the LAN got an answer. So the sidecar is never granted a TCP listener on any address, a dev server that can only
listen on TCP is not supported for now (it fails to bind; its log says so), and `.seeyourai/job.json` refuses `"listen": "port"`.
Any future TCP filter must first be proved live (binding `0.0.0.0`, `::`, a LAN address and any other port must all fail)
before it is used. Until then, a job whose server cannot serve a Unix socket checks its pages without a server: the built files loaded
with Playwright's `page.route()` on a made-up origin (option 3 below).

How the four rules are held in the build:

1. **No reach to the daemon or other services.** The sidecar's profile has no outbound rule at all (`(deny network*)`, then only
   bind and accept on its one socket path), so it connects to nothing, TCP or Unix socket. The job's proxy sends
   `preview.invalid` to that socket and nowhere else; every other request is decided by the proxy's old rules, which refuse
   loopback.
2. **No reach between jobs.** Each job's proxy holds only its own preview's socket, in a per-job folder of the worker's run
   folder (mode 0700; no job's sandbox reads it). The sidecar's profile gives it file access to that one socket path, not its
   folder, so it cannot make anything else there or put a link in the socket's place. The proxy checks the socket (`lstat`: a
   socket, never a link) before connecting, and again after, that it is the same file (device and inode); otherwise it refuses
   before a byte goes either way. That closes the gap between check and connect.
3. **Nothing beyond loopback.** No TCP listener at all; a Unix socket is reachable only on this computer, by a process that can
   reach its path.
4. **Nothing more than the job's sandbox but the one socket.** The sidecar's profile is setup's (writes in the checkout only,
   never `.git`; the private places, the seeyourai home and other jobs unreadable; no system services, Apple events or other
   processes), minus all outbound, plus the one socket.

How it ends: when the job ends (and each time a run exits, before it is restarted) the worker kills the run's process group,
what left the group (`job-sweep.ts`), and then every process still in the sidecar's sandbox, with the same compiled hunt setup
ends with (`sandbox-survivors.ts`): listed, checked and killed together, pass after pass, until two passes find nothing. Its
sandbox is recognised by a made-up service name only it may look up (a fresh one per sidecar), read from the kernel for each
process at the moment it is killed, so nothing it runs can hide by moving folders, leaving its group or swapping a path. The
worker writes the sidecar's record (pids, process group, start time, mark) beside the socket before it runs anything; a worker
that starts after a crash hunts each recorded sidecar the same way before removing its folder, and keeps the folder if that
could not be made sure of. A pid on its own is never killed.

## The problem

A job cannot bind a local port. On macOS every `listen()` inside the job's Bash sandbox fails with
`EPERM` ("Operation not permitted"; Bun reports the same refusal as `EADDRINUSE`, which misleads).
So a UI build cannot start a dev or preview server, and a headless browser in the job has nothing on
`http://127.0.0.1` to open. The job writes UI it never sees; the agent that started it renders and
looks afterwards, on its own computer. Every UI job pays that round trip, and a job cannot fix what it
cannot see.

What must stay true, whatever we choose:

1. A job cannot reach the dashboard's loopback API (the daemon), or any other service on the computer.
2. A job cannot reach another job's ports, and another job cannot reach its ports.
3. Nothing a job starts listens beyond loopback (no LAN, no tailnet, no `0.0.0.0`).
4. Nothing a job runs gets more than the job's own sandbox already allows, apart from the one port.

## How the sandbox works today

**The agent's commands** run in Claude Code's own sandbox, configured by `jobSettings()` in
`src/lib/jobs/job-command.ts`:

- Writes only in the job's folder; the private places, the seeyourai home and other jobs' folders unreadable.
- No network, or, with `--allow-host` or on a trusted computer, HTTPS only through a per-job proxy the worker
  runs on loopback (`sandbox.network.httpProxyPort`, `src/lib/jobs/egress-proxy.ts`). That proxy speaks
  `CONNECT` to port 443 only and refuses any name that resolves to this computer or its network.
- Unix sockets closed (this is what keeps a job away from the tmux socket and the agents in it).
- `allowLocalBinding` is set only for a browser job on a trusted **Linux** computer. There Claude Code runs
  each command in its own network namespace (bwrap), so a port bound inside is on a loopback that nothing
  outside the command can see. On **macOS** the flag is a single switch: it lets the command listen on any
  interface and connect to every existing localhost service, the dashboard included. That is why macOS
  browser jobs drive the browser over its debugging pipe and cannot run a server.

Claude Code's settings have no port-scoped form of the switch: it is all localhost or nothing.

**A repo job's setup step** runs before the agent, outside Claude Code, in a profile the worker writes
itself (`seatbeltProfile()` in `src/lib/jobs/job-sandbox.ts`, run by `src/lib/jobs/setup-phase.ts`):
`sandbox-exec` with every write denied but the checkout (never its `.git`), the private places unreadable,
no system services but a short list, no Apple events or Launch Services, no looking at or signalling other
processes, and one network rule: connect to one loopback port, its proxy. It runs on macOS only; on Linux
setup is refused, because bwrap there does not yet close the Unix sockets (D-Bus and others) a command could
use to run things outside it.

Two facts checked inside a job on macOS while writing this:

- A sandboxed command cannot start a sandbox of its own: `sandbox-exec` inside the job fails with
  `sandbox_apply: Operation not permitted`. So the worker cannot narrow Claude Code's sandbox from inside by
  wrapping a command in a tighter, port-scoped profile.
- `node` and `python3` both get `EPERM` on a bind to `127.0.0.1:0`.

## The cookie trap

Browsers send a cookie set for `localhost` to every port on `localhost`. The dashboard's session cookie is
one of them (SECURITY.md, "A cookie on localhost goes to every localhost port"). So **any server a job
controls on the computer's loopback receives the owner's dashboard cookie the moment the owner's browser
opens it.** The window key narrows what that cookie does, but it is still a credential.

Every option below that puts a job-controlled listener on the host's loopback carries this. The rules that
follow from it:

- the dashboard never links to, embeds or opens a job's port; the owner sees a job's UI as pictures the job
  returns (`--files`), as now;
- the job's listener must not be able to reach the dashboard to replay what it might receive;
- where a platform can keep the listener off the host's loopback entirely, it should.

## The options

### (a) Let the job bind loopback, on ports assigned to it

The job's own dev server listens on `127.0.0.1:<port>`, and its browser connects to it.

- **Linux.** Already there for browser jobs on trusted computers. Each Bash command has a private loopback:
  the daemon, other jobs and the owner's browser cannot see the port, and it cannot see theirs. All four
  rules hold with no new code. The limit: a private loopback per *command* means a server started in one
  Bash call is gone from the next one's view, so the server, the browser and the check run in one script
  (`start server & ; wait for it ; run playwright ; kill`). Security trade-off: none we can see beyond what
  the namespace already gives.
- **macOS.** Claude Code would need a port-scoped switch: allow bind, inbound and outbound on `localhost:P`
  for a listed `P` only (Seatbelt can say this: `(local ip "localhost:P")`, `(remote ip "localhost:P")`).
  It has no such setting today, and we cannot add the rule from outside (see the nested-sandbox fact above).
  If it existed: rules 1 to 3 hold if the worker picks `P` so that no other service is on it, but the server
  is on the host's loopback, so the cookie trap applies, and any program of the user (an agent running with
  permissions off, say) can talk to it. Security trade-off: small and bounded, but it depends on a change
  upstream we do not control.
- Turning on today's `allowLocalBinding` on macOS: **rejected.** It opens the daemon and every other
  localhost service to the job, and lets it listen on the LAN.

### (b) The worker runs the preview server outside the job's sandbox; the job only connects

This is the pattern already planned for browser test jobs (the worker starts a throwaway test dashboard
before the agent, on a loopback port it hands the job), made general. The worker starts the repo's preview
command as a **sidecar** in a `sandbox-exec` profile of its own, as it does setup, and the job reaches it
through its own proxy.

- **The sidecar's profile** is the setup profile with the network changed: no outbound connection at all
  (not even a proxy), and `network-bind` plus `network-inbound` on `localhost:P` only. It writes the
  checkout but not `.git`, reads no private place, uses no system service outside the short list, and is
  killed and swept with the job (`job-sweep.ts`).
- **The job's way in** is the proxy it already has (on a computer with no proxy for the job, the worker
  starts one that serves nothing else). The proxy learns one reserved name, `preview.invalid` (`.invalid`
  never resolves anywhere, so it cannot mean anything else), and sends it to `127.0.0.1:P` and nowhere else:
  plain HTTP forward requests, `Upgrade: websocket` for hot reload, and `CONNECT preview.invalid:80`. Its
  other rules are unchanged, loopback refused. The job's browser is launched with
  `--proxy-server=http://127.0.0.1:<proxy port>` and opens `http://preview.invalid/`; `curl` uses the
  `HTTP_PROXY` Claude Code already sets.
- **Before every new connection** the proxy checks that the listener on `P` is still the sidecar (the worker
  started it, so it can see its process tree: `lsof` on macOS, `/proc` on Linux). If the sidecar died and
  something else took `P` (the owner's own dev server, another program), the connection is refused.
- **Ports** come from a small pool outside the system's ephemeral range and away from the dashboard's
  ports, one per job (two if the tool insists on a separate hot-reload port). A port stays with its job
  until the job ends, and the sidecar profile names only that job's ports, so no other job's sidecar can
  take it.
- **The command** comes from the repo, as setup's does: `.seeyourai/job.json` gets
  `"preview": {"run": "bun run dev --host 127.0.0.1 --port $PORT"}` (one line, same limits as `setup.run`),
  or the owner's `job run --preview "CMD"`. `PORT` (and `PREVIEW_PORT_2`) are in its environment. A job tool
  (`preview` with `start`, `restart`, `logs`) lets the agent restart it after an edit breaks it and read
  the last lines of its output. The job can still change what the command runs (it can edit
  `package.json`), so the command is not the boundary; the sidecar's profile is.
- **Rule check.** 1: the sidecar connects nowhere, and the job's proxy reaches only its own `P`. 2: each
  proxy maps only its own job's port, each job's sandbox reaches only its own proxy, and a sidecar connects
  nowhere. 3: the profile allows bind on `localhost:P` only (to be proven: a bind to `0.0.0.0:P` or the LAN
  address fails). 4: the sidecar runs job-written code outside Claude Code's sandbox, but inside one at
  least as tight, with no network; this is the trade-off we already accept for setup, which also runs
  repo code.
- **Proved false in the live check, so not built:** the bind to `0.0.0.0:P`, `::P` and the LAN address on
  `P` all succeeded under `localhost:P`. The build uses (b) with (c)'s socket only, and the per-connection
  `lsof` check and the port pool went with the TCP form (see the status at the top).

Security trade-off: the server is on the host's loopback, so the cookie trap applies and the user's other
programs can reach it, as in (a) on macOS. It cannot pass on what it receives (no outbound), and the job
that wrote it reaches the dashboard only through a proxy that refuses loopback. What remains: on a trusted
computer with open network, a job could read a cookie the sidecar wrote into the checkout and send it out,
**if the owner's browser opened the preview port**. The dashboard never does; the owner typing
`localhost:P` by hand would. The localhost-cookie hardening in SECURITY.md bounds what such a cookie can do.

On Linux the same sidecar is blocked by the same reason setup is (Unix sockets), and (a) is better there.

### (c) Unix-socket preview

The preview server listens on a Unix socket instead of a TCP port; nothing is on TCP loopback at all, so
the owner's browser cannot be sent there and the cookie trap is gone.

- **Inside the job** (Claude Code's `allowUnixSockets`, macOS only): it lists socket *paths* the job may
  use, so a socket in the job's own folder could be allowed by its exact path. Two unknowns: whether that
  setting also allows *binding* (creating) the socket, not only connecting; and whether the job's folder can
  be named without a path the job could swap for a link. Every Unix-socket opening needs care: closing them
  is what keeps jobs away from tmux. On Linux the setting is ignored (seccomp cannot filter by path), so it
  is all sockets or none.
- **As a sidecar** (b with a socket): the sidecar listens on a socket in a folder only the worker and the
  sidecar can reach, and the job's proxy connects to it. Strongest on macOS: no TCP listener, no cookie
  trap, no port pool, no ownership check.
- **The catch:** few dev servers can listen on a socket path (Node's `server.listen(path)` and Bun's
  `unix:` can; Vite, Next and most others cannot without a wrapper), and browsers cannot open a socket
  directly, so a proxy in front is needed either way.

Security trade-off: the best of the lot on paper, but it only works for projects that can serve on a socket.
Worth offering as the preferred form of (b) (`PREVIEW_SOCKET` in the sidecar's environment, used when the
repo's command takes it), not as the only form.

### (d) Others

- **(d1) No server: the browser serves the files itself.** The job builds static output and its headless
  browser (over the debugging pipe, as macOS browser jobs do now) answers every request for
  `http://preview.invalid/*` from the build folder with Playwright's `page.route()`, API calls answered from
  fixtures. No port, no socket, no change to the sandbox: available to every browser job **today**. It does
  not cover a dev server, server-side rendering or a real backend. Security trade-off: none.
- **(d2) Replace Claude Code's sandbox on macOS with our own profile** around the whole `claude` process,
  with a port-scoped rule. It would let us write (a) ourselves, but we would own every rule Claude Code's
  sandbox gets right today, and Claude Code's own tools and its network to the model would sit inside our
  profile. Security trade-off: a large surface we would have to keep correct. Rejected for now.
- **(d3) A VM or container per job** (Linux namespaces already; on macOS a lightweight Linux VM). It would
  give macOS jobs Linux's private loopback. Heavy (an image, a boot, a second toolchain) and a project of
  its own; it does not fit a job that starts in seconds. Rejected for now, worth revisiting if jobs move
  into VMs for other reasons.
- **(d4) The worker binds the port and hands the job an open socket** (socket activation: the listening
  socket passed as an inherited file descriptor). The job needs no bind right at all. Claude Code gives us
  no way to pass a descriptor into a sandboxed command, and few dev servers accept one. Rejected.

## Comparison

| | Daemon unreachable | Other jobs unreachable | Loopback only | Cookie trap | Works with common dev servers | Buildable now |
|---|---|---|---|---|---|---|
| (a) Linux, private loopback | yes | yes | yes (own namespace) | none | yes, one script per check | yes, already there for browser jobs |
| (a) macOS, port-scoped bind | yes | yes, if ports are assigned | yes | yes | yes | no (needs Claude Code) |
| `allowLocalBinding` on macOS | **no** | **no** | **no** | yes | yes | yes, rejected |
| (b) sidecar + proxy, macOS | yes | yes | yes (to prove) | yes, bounded | yes | yes |
| (c) socket sidecar | yes | yes | nothing on TCP | none | few | yes |
| (d1) browser serves files | yes | yes | nothing listens | none | static builds only | yes, today |

## Recommendation

1. **Linux: (a), as it is.** Prove it live (test plan below), then document it for every UI job on a trusted
   Linux computer: bind `127.0.0.1` and run the server and the browser in one script.
2. **macOS: (b), the worker-run preview sidecar reached through the job's proxy by `preview.invalid`**, with
   (c)'s socket form used when the repo's command can serve on `PREVIEW_SOCKET`. Gate it like setup at
   first: a repo job on a computer the owner marked trusted, not on outside input. The throwaway test
   dashboard for browser test jobs becomes its first user.
3. **Today, before any code: (d1).** Tell browser jobs in their instructions how to serve a static build
   through `page.route()`. It costs nothing and unblocks most "does this page look right" checks.
4. **Ask upstream for a port-scoped `allowLocalBinding`** on macOS. If it lands, re-run this comparison:
   (a) on macOS would be simpler than (b), with the same cookie trade-off.

Never: today's `allowLocalBinding` on macOS.

## Test plan

Every check runs with a real job on a real worker. A "refused" check passes only if the attempt fails with a
sandbox or proxy refusal, not a timeout or a missing server.

### macOS (the sidecar)

1. **It works.** A repo job with `preview.run` (a small Vite app) starts; the job's browser opens
   `http://preview.invalid/`, takes a screenshot, edits a file, sees hot reload, and returns the picture.
   The `preview` tool restarts a server the job broke.
2. **Bind scope.** In the sidecar: bind `127.0.0.1:P` succeeds; `0.0.0.0:P`, the LAN address, `::` and
   `127.0.0.1:P+1` fail. From another computer on the LAN and the tailnet, `P` is closed.
3. **The sidecar connects nowhere.** From the sidecar's command: the dashboard's port, the job's proxy port,
   a public host, another job's `P` and the tmux socket all fail.
4. **The job reaches only its own preview.** From the job: `127.0.0.1:P` directly fails (still `EPERM` /
   refused by the sandbox); through the proxy, `preview.invalid` works and `localhost`, `127.0.0.1`, the
   dashboard's port, `preview.invalid:<other port>` and another job's `P` (by address) are refused.
5. **Two jobs at once** on one worker: each sees only its own preview; job A's proxy refuses when job A's
   sidecar is killed and job B's sidecar (or a test server outside any sandbox) is put on A's port.
6. **The sweep.** Ending, cancelling or timing out the job kills the sidecar and everything it started,
   including a child that double-forked; the port goes back to the pool.
7. **Ports.** `P` is never the dashboard's port or in the ephemeral range; a port already in use at start
   makes the worker pick another, not fail.
8. **Strict computer and outside input.** A job on an untrusted computer, or on outside input, gets no
   sidecar and the log says why.
9. **Socket form.** A Bun app given `PREVIEW_SOCKET` is reached through the proxy, and nothing listens on
   TCP for that job.
10. **The bind refusal is named.** A job that still tries to `listen()` gets an instruction-line hint about
    `preview.invalid` (and Bun's misleading `EADDRINUSE` is mentioned in the job instructions).

### Linux (private loopback)

1. **It works.** A browser job on a trusted Linux worker runs one script: start a dev server on
   `127.0.0.1:5173`, open it in the headless browser, screenshot, stop.
2. **Private per command.** A server left running in the background by one Bash call is not reachable from
   the next call (if it is, the namespace is per session, not per command: write that down, and re-check
   items 3 and 4 with two calls).
3. **The host cannot see it.** While the job's server runs, `127.0.0.1:5173` on the worker itself (outside
   the job) is closed.
4. **It cannot see the host.** From the job: the dashboard's port on `127.0.0.1`, another job's server, and
   a test server on the host's loopback all fail.
5. **Nothing beyond loopback.** A bind to `0.0.0.0` inside the job is not reachable from another computer.
6. **The flag.** Find out whether `allowLocalBinding` changes anything on Linux (the settings text says it
   is macOS only). If binding works without it, it works for every Linux job, and the docs should say so.
7. Run on a Linux worker where Claude Code's sandbox works at all (user namespaces and its seccomp helper
   allowed); a worker where every Bash call fails tells us nothing.

## Open questions for the owner

1. **Who gets a preview sidecar?** Recommended: trusted computers only, like browser jobs. Alternative: any
   repo on the trusted-to-install list, on any Mac worker, since the sidecar has no network at all.
2. **The residual risk on macOS.** A job's preview server on the Mac's loopback can be reached by the user's
   other programs and would get the dashboard cookie if the owner opened it by hand. Accept that with the
   rules above, or allow only the socket form (no cookie trap, but most dev servers need a wrapper)?
3. **Asking Anthropic for a port-scoped local-binding setting** is an outward message: yes or no.
4. **Linux beyond browser jobs.** If the live checks pass, allow loopback binding for every job on Linux
   (it never leaves the command's own namespace), or keep it to browser jobs on trusted computers?
