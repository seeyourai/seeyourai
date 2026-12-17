# Contributing

Thanks for helping. This page is the short version of how to build, test and send a change. [AGENTS.md](AGENTS.md) goes deeper on how the code fits together.

## What you need

- [Bun](https://bun.sh)
- [Claude Code](https://docs.claude.com/en/docs/claude-code), signed in, to run a real agent (the tests do not need it)
- git, and tmux for anything that touches agents

## Get the code and run it

```bash
git clone https://github.com/seeyourai/seeyourai
cd seeyourai
bun install
bun src/cli.ts --help      # the CLI, straight from the checkout
bun src/cli.ts dashboard   # the dashboard, in this terminal
```

To install the checkout as your `seeyourai` command, see [From source](README.md#from-source-advanced).

## Check your change

```bash
bun run typecheck                               # all four TypeScript projects
bun test tests/<name>.test.ts                   # the files you touched, from the repo root
env -u TMUX -u TMUX_PANE bun test               # everything (outside tmux if agents are running)
```

`bun run test` runs the whole suite in parallel. Tests that need `ps` or `lsof` may fail in a sandbox. Say so in your PR if that is why.

## Where things live

| Path | What |
| --- | --- |
| `src/cli.ts`, `src/cli/` | the CLI entry and its dispatch |
| `src/commands/` | one file per command |
| `src/lib/` | shared code |
| `src/ui/` | the dashboard (React) |
| `tests/` | the `bun test` suite |
| `docs/` | the docs and the pictures in `docs/media/` |
| `tools/media/` | makes the pictures, from made-up data |

## Pictures

If you change the dashboard, update its pictures with the media tool, never a screenshot of your own machine:

```bash
bun tools/media/media.ts --list     # the scenes
bun tools/media/media.ts bot talk   # remake the scenes you changed
```

It needs chrome-headless-shell and the webp tools; [tools/media/README.md](tools/media/README.md) has the details. All data in a picture is made up.

## Sending a pull request

- One focused change per PR. Smaller is easier to review.
- Describe it in plain words: what was wrong or missing, and what is different now.
- Say what you checked and what you did not (for example, "typecheck and the touched tests pass; I did not run it on Linux").
- A change in behaviour comes with a test. A docs change needs no test, but run the commands you wrote.
- Keep it to one commit when you can; amend it for review fixes.

## Nothing private, ever

This repo is public. Code, tests, docs, pictures, commit messages and PR text must not contain real names, hostnames, IP addresses, emails, tokens, keys, chat ids or personal paths such as `/Users/<you>/…`. Environment variable names are fine; real values are not. Example data is invented (`helperbot`, `demo-host`, `you@example.com`), not real data with the names changed. Check your diff before you push.

## Reporting a security problem

Please do not open a public issue. Open a private security advisory on GitHub (the repo's **Security** tab, then **Report a vulnerability**). For what an agent and the dashboard can do by design, read [docs/SECURITY.md](docs/SECURITY.md).

## License

By contributing you agree your work is under the [Apache License 2.0](LICENSE).
