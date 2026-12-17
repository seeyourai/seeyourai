# Tests

```sh
bun run typecheck
bun run test
```

`bun run test` is `bun test --parallel=4`: every `*.test.ts` here, four files at a time, in
about a minute and a half (plain `bun test` runs them one after the other, several minutes).
`bunfig.toml` cannot set this (bun 1.4.5 ignores `parallel` there), so it is the script.
Each test gets 20s, not bun's default 5s: on GitHub's shared Linux runner, four files at once,
ordinary tests that take well under a second here took 5-7s.
Four is the most to use on a machine that also runs bots: each worker can have a tmux server,
a stand-in Claude and a channel server going at once.

It runs every `*.test.ts` here. It needs `bun`, `tmux`, `git` and `openssl`, and nothing else:
no Claude sign-in, no network, no running dashboard. GitHub runs the same two commands on
Linux and macOS for every push and pull request (`.github/workflows/test.yml`).

The tests never touch your own setup. `preload.ts` (loaded by `bunfig.toml`) removes any
`BOT_*`, `SEEYOURAI_*` and `TMUX` variables a bot session left in the environment, every
test works in its own temp folder, and tests that need tmux start their own server
(`tmux-sandbox.ts`).

A test that needs a tmux server, `ps` or `lsof`, a listening port or a nested `sandbox-exec`
says so with `needs(...)` from `helpers/capabilities.ts`. Where one is missing (a job's
sandbox) the test is skipped with "[skipped here: needs ...]" in its name, so a skip is never
mistaken for a regression. On a normal computer nothing is skipped.

- `fixtures/`: stand-ins used by the tests (a fake `claude`, a fake Ollama, a live daemon
  with a PIN, sample audio).

## Acceptance scripts

`acceptance/` holds three end-to-end runs against the real thing. They are not part of
`bun test` and not run on GitHub, because each one uses something real:

| Script | What it checks | What it uses |
| --- | --- | --- |
| `first-bot.sh` | From a checkout to a bot that answers: install, doctor, new bot, a message and its reply, restart, stop, start, remove | Your Claude sign-in; a few short messages on your plan |
| `setup-ollama.sh` | Setting up a bot on a local Ollama model, as the dashboard does it | About 5 GB of memory for the model; no Claude plan |
| `speech.sh` | Speech to text: what is missing, setting it up, transcribing | A 488 MB download; installs ffmpeg and whisper-cpp with Homebrew if missing |

Each one works in a temp folder with its own ports and tmux, and leaves your own install
alone. `KEEP=1` leaves the folder for a look. The header of each script says more.
