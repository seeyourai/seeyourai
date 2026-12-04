# Demo kit

Makes the pictures and clips in [docs/GALLERY.md](../docs/GALLERY.md): made-up bots on a
throwaway install. No Claude account, no tokens.

```bash
examples/demo/up              # fresh sandbox from examples/demo/seed, prints its URL
examples/demo/record          # fresh sandbox, then every shot (about 8 minutes)
examples/demo/record chat     # only this one, on the running demo
examples/demo/down            # stop it and delete the sandbox
```

**Needs** macOS, Bun, tmux, git, ffmpeg, and Chrome or Chromium (`CHROME=/path` if it is
not found). Linux is untested. Playwright's headless shell is used when it is installed.

**Writes** GIFs and MP4s to `examples/demo/out/` (not in git: they are served from seeyour.ai/media, so copy new ones there).
The pictures in `docs/media` are made by `bun run media` ([tools/media](../../tools/media/README.md)),
without tmux or a sandbox and the same every time.

## Change it

- **A bot:** add `seed/bots/<name>/` with `bot.json`, `script.json` (what it answers) and a
  `brain/` folder. `"sample": true` starts from `bots/<name>` of this repo.
- **Mail, usage:** `seed/mail.json`, `seed/usage.json`. Dates are "ago" (`2h4m`), so a
  new seed is always fresh; the random seed is fixed, so it is always the same.
- **A shot:** one entry in `shots.ts`. Then add it to `docs/GALLERY.md`. Look at the result.

- **What it is recorded on:** `on` in the shot. `seeded` (the made-up bots, the default),
  `speech` (the same, without speech to text), `fresh` (installed, no bots, nobody signed in)
  or `bare` (a checkout `install.sh` has not seen). All but the first get a sandbox of their
  own, and so does a shot that changes the bots (`alone`).
- **What a bot made in a shot answers:** `seed/new/<name>.json`.
- **A video of several clips:** `kind: 'joined'` and `parts`; a clip's `d.note('...')` is a
  caption there and nowhere else. It joins what is in `examples/demo/out`, so record the parts first.

## Stand-ins

The installer, commands, dashboard and channels are the real ones. Below them: `claude`
(scripted; its sign-in takes any code and signs nobody in), `launchctl` (knows one service,
the demo's dashboard, and only on `bare`), Ollama (`tests/fixtures/fake-ollama.ts`), and for
speech Homebrew, ffmpeg, whisper-cli and the model (its real name and size, empty). The
host's name is replaced in `kit/serve.ts`.

## Isolation

Everything runs in `/tmp/demo` with its own HOME, tmux socket, loopback port 4390 and
stand-ins for `claude`, `launchctl`, `crontab`, `security`, `brew` and `tailscale`, which the
harness finds first (`.local/bin` in the sandbox). It refuses to
start in a real `~/.seeyourai`, in a folder it did not make, or on a port that is taken
or 4300-4302. Change them with `SEEYOURAI_DEMO_DIR` and `SEEYOURAI_DEMO_PORT`; the folder
name is visible in the pictures.

`record` fails if the seed or any recorded page shows this machine's user, home path,
host names or addresses.

Clips may be sped up (`speed` in `shots.ts`; say so beside them). Nothing is transcribed or spoken.
