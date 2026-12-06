# seeyourai — working in this repo

This is the **harness** (the engine), not a bot. It's a lightweight, self-hosted
runtime that keeps always-on Claude Code agents ("bots") alive, git-syncs their
brain, fires scheduled prompts, and reaches them over a chat channel — on macOS
and Linux. A bot is a *separate* folder or repo that this harness runs, with its own
config, memory, schedules, and `AGENTS.md` personality (`CLAUDE.md` in older bots).
Don't confuse the two: this file guides development **of the harness**; a bot has its own.

Start with [README.md](README.md) and [docs/](docs/) for how it fits together.

## Implementation: TypeScript on Bun

The harness is **TypeScript, run with [Bun](https://bun.sh)** — the code lives in
`src/` (`src/cli.ts` dispatcher, `src/commands/<verb>.ts`, `src/lib/*.ts`), with a
`bun test` suite in `tests/`. `bin/seeyourai` is a thin **opaque launcher** that
runs `src/cli.ts`; end users, the launchd/systemd service, cron, and per-bot
aliases all call `seeyourai` and never see bun/TS underneath — so a compiled
binary (`./install.sh --compiled`, `bun build --compile`) can replace it later
with nothing above it changing.

Work on the harness in TypeScript: `bun run typecheck` + `bun test` must stay
green (see the testing convention below — real behavior, not syntax-only).

## Architecture (the essentials)

- **Two directories** (`src/lib/bot/config.ts` `resolveBotContext` resolves both):
  `SEEYOURAI_DIR` = this engine (read-only to a bot); `BOT_DIR` = the bot's own repo
  (its config/memory/schedules/`.watchdog` state). Standalone → equal. Shared
  install (N separate bots, the default) → `BOT_DIR` is set per bot. Submodule inside
  a bot's repo → auto-detected via the git superproject.
- **watchdog** (`src/commands/watchdog.ts`, run as `seeyourai internal watchdog`)
  — relaunch loop: commit/push/rebase the bot's brain, provision skills/hooks,
  auto-accept startup prompts, then run `BOT_CMD`. `src/commands/launch.ts`
  (`seeyourai bot launch`) runs it inside tmux (the service entrypoint).
- **Scheduler** — ONE machine-wide tick runs **`seeyourai tick`** every minute
  (macOS: the `ai.seeyour.tick` LaunchAgent; Linux: a crontab line,
  `src/commands/register-cron.ts`); it walks every declared bot and runs each one's tick (`src/commands/tick.ts`:
  autosync + fire `schedules/*.md` whose `cron:` matches via `src/lib/bot/cron.ts`,
  injecting a prompt into that bot's tmux session via `src/commands/run-schedule.ts`).
  The tick never changes as bots are added/removed.
- **`seeyourai` CLI** (`src/cli.ts`) — noun-first: per-bot verbs are under `bot`
  (`seeyourai bot run|launch|restart|logs|list|add|remove|alias|config|access …`);
  the rest stay top-level (schedule/tick/update/…). A bot is declared
  by a NON-git file `~/.seeyourai/bots/<name>.env` (BOT_REPO, BOT_DIR, BOT_CMD,
  SEEYOURAI_DIR/VERSION, channel config); the CLI loads it, clones the brain if
  missing, and delegates to the harness that bot selects. Everything lives under
  `~/.seeyourai/`.
- **Config vs brain split** — the `.env` declaration (non-git) holds tokens/IDs and
  launch config; the bot's *brain* repo (git, encrypted) holds `AGENTS.md`, memory,
  schedules, skills (`.agents/skills/`, with `.claude/skills` a symlink to it, because
  Claude Code reads skills only from there today). Personas live in the brain (person-first; channel access optional).

## Conventions — follow these

- **Public repo. NO personal data, ever.** No names, real emails, phone numbers,
  chat IDs, tokens, or other personal specifics in the committed tree. Anything
  identity-like lives in a bot's gitignored `config/bot.env` or its encrypted
  brain — never here. Examples use generic placeholders (`mybot`, `BOTNAME`).
- **TypeScript on Bun, cross-platform.** Code is TS in `src/`, run with Bun;
  keep it portable across macOS and Linux. Prefer Bun/Node APIs over shelling
  out, but subprocess calls (git, tmux, launchctl/systemctl) go through
  `src/lib/system/proc.ts`'s argv-array `execCapture` — never a shell string. `bun run
  typecheck` clean. Any leftover bash (the `bin/seeyourai` launcher, installer)
  stays `bash -n` clean and portable.
- **Lightweight.** This sits on top of stock Claude Code — don't reinvent the
  agent or add heavy config/build systems. Runtime deps are minimal (see
  `package.json`); one `bot.env` file per bot, not a framework.
- **Test real behavior, not just syntax.** `bun test` must exercise real
  behavior: multi-bot tick logic against temp dirs, the dispatcher as a
  subprocess, git/tmux flows against real (isolated) servers. When touching
  tmux, isolate with a private `TMUX_TMPDIR` (short path — the socket has a
  ~104-byte limit) so tests never hit this machine's real sessions. Don't ship
  engine changes on typecheck alone.
- **Every picture in `docs/media` can be made again.** `bun run media` makes them
  from made-up data ([tools/media](tools/media/README.md)), one scene per file; it
  is the only way they are made. A PR that adds or changes one adds or changes its
  scene (`tools/media/scenes/`), runs `bun run media <scene>` and looks at the
  result, then runs `bun run media --check-churn` and puts back any picture it
  lists (changed bytes, same look). That check is local: CI has no webp tools.
- **Dashboard UI is styled with Tailwind utilities (v4), no inline styles.** New and
  changed code in `src/ui/` puts classes on the element (`className="row gap-2 mt-3 text-dim"`),
  never `style={{…}}`; a value that changes at run time (a width from data, a colour from a
  state) goes in a CSS custom property set by `style`, read by a utility
  (`style={{ '--w': pct }}` + `w-(--w)`), or picks between whole class names. The look is the
  existing design, by reference: `src/ui/tailwind.css` maps the custom properties at the top
  of `src/ui/styles.css` to tokens, and Tailwind's own palette, radii, fonts and breakpoints are
  switched off, so there is no `bg-red-500`. Tokens: colours `bg`, `surface`, `raised`, `line`
  (`--border`), `line-soft`, `fg` (`--text`), `dim` (`--text-dim`), `faint` (`--text-faint`),
  `accent`, `accent-from`, `accent-to`, `ok`, `warn`, `err`, `info` (`bg-surface`,
  `border-line`, `text-dim`, `text-err`); radii `rounded-card` (`--radius`, 10px) and
  `rounded-ctl` (`--radius-sm`, 6px); `font-sans` and `font-mono`; the phone/desktop split is
  `desk:` (860px and up), so `flex-col desk:flex-row` is a column on a phone. Spacing and the
  text sizes are in px (`p-3` is 12px, `text-sm` 13px), not rem: the page's root size is 14px.
  Utilities are built from the classes found in `src/ui/**` (`src/commands/ui-built.ts`, in a
  child process, never in the daemon; not committed), so write class names whole (no
  `` `mt-${n}` ``). They sit in a layer above `styles.css`, so `class="card mt-0"` does what it
  says. Tailwind's reset (preflight) is deliberately not in. Old rules in `styles.css` stay until
  the page that uses them is converted; delete a rule when its last user goes. The talk SDK
  (`packages/talk-sdk`, classes `psdk-`) stays plain CSS with no Tailwind in it: other apps
  install it.
- **Keep both consumption models working** (the shared install, and a submodule
  inside a bot's repo) — they share `config.ts`'s `resolveBotContext` `BOT_DIR`/`SEEYOURAI_DIR`
  resolution.

## Commits

- **Author only — give NO credit to Claude or any AI.** Do not add
  `Co-Authored-By: Claude`, `Generated with Claude`, session-URL trailers, or any
  similar attribution to commit messages or PR bodies. Commits are authored by
  the account making them, full stop.
- **Use a private no-reply email, never a real one.** Set the git identity
  to an ID-based GitHub no-reply address. Never let a real
  email land in history.
- Write a clear subject (≤72 chars, imperative) and a useful body; group related
  changes.

## Releasing

A release is a git **tag** on main: `vYYYY.M.N`, the N-th release of that month
(`v2026.12.1`, `v2026.12.2`, then `v2027.1.1` in January); a pre-release is
`vYYYY.M.N-beta.K`, installed only by naming it (`update --latest` and auto-update skip
betas). All are semver. One tag for the whole repo: the harness and the
talk SDK (`packages/talk-sdk`) are released together. Release = tag the next
`vYYYY.M.N` on main and push the tag; that is all. No file holds the version: `seeyourai version`,
the daemon and the app talk API's `/health` read it from the tag at HEAD
(`src/lib/core/release-version.ts`), and off a tag it is `<last tag>-dev+<sha>`. `VERSION`
only marks the harness root. A GitHub **Release** = a tag + notes. Consumers install
via `git clone` + `git checkout <tag>` (+ `install.sh` to put `seeyourai` on PATH).
No package manager. Tagging is the owner's call.
