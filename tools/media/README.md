# bun run media

Makes every picture in `docs/media/` again, from made-up data. It is the one way they are made:
each picture is one **scene**, and every file in `docs/media` belongs to exactly one scene
(or is listed in `SKIPPED` in [`scenes.ts`](scenes.ts), with what makes it instead).

```bash
bun run media                      # every picture (about 6 minutes)
bun run media bot talk             # just these scenes
bun run media bots                 # every scene of one stage (an example machine)
bun run media --list               # the scenes by stage, and the pictures not made here
bun run media --check-churn [base] # pictures changed against base (origin/main) that look the same
```

Each scene prints one line: `unchanged` (with `(N px noise)` if some pixels moved), `updated (N px differ, P%)`, `updated (new size)` or `new`.

**Needs** Bun, chrome-headless-shell, and the webp tools `cwebp` and `dwebp` (`brew install webp`,
`apt install webp`). It is looked for in this order: `SEEYOURAI_MEDIA_CHROME`, `chrome-headless-shell` on PATH, then
playwright's own download (`bunx playwright-core install chromium-headless-shell`). Never Google Chrome.app.
There is no fallback encoder: if a webp tool is missing the run stops before it starts.
`--check-churn` needs only git and `dwebp`, no browser.

## What a run does

- **Stages** ([`stages.ts`](stages.ts), [`stages/`](stages)) are made-up machines: a
  seeyourai home in a throwaway folder under `/tmp/seeyourai-media` (`SEEYOURAI_MEDIA_DIR` to
  move it), with made-up bots, mail, chats, schedules and usage, served by the real dashboard
  (`startDaemon`) in a process of its own, on a port of its own (4388-4399). Its PATH holds
  only stand-ins: tmux, ps and tailscale answer as the example machine; launchctl, git,
  claude and the rest refuse. A stage never touches `~/.seeyourai`, a real dashboard or a
  bot, and makes no network call: the example tailnet address (100.64.0.1) is the stage
  over loopback, and any other address is refused unless the stage answers it itself.
- **Scenes** ([`scenes/`](scenes)) open a page of a stage (or `docs/` served as plain files,
  for the buddy demo) in headless Chrome, wait until it shows what the picture is of, maybe
  click something, and take the picture. Most are one line: `shot(name, about, stage, {
  path, size, ready })`; `pair(...)` makes the same page on a desktop and a phone.
- **The same picture every time.** Every stage's clock is fixed at 2 December 2026, 14:53 UTC,
  and so is the page's. Pages with nothing moving get a fixed clock; anything animated (the
  talk orb, an avatar, the buddy) gets a paused one that the scene runs by exact amounts.
  Motion is reduced, and a scene waits for its content and then for the page to stop
  changing, never for a fixed time.
- **Nothing private.** Every page is checked before it is saved: no name of this machine or
  its user, no real path or address. A page that shows one fails its scene.

## Same picture, or a new one?

A new picture replaces the old file only if it **looks** different. Both are decoded
(`dwebp`) and compared pixel by pixel with [pixelmatch](https://github.com/mapbox/pixelmatch)
([`lib/compare.ts`](lib/compare.ts)): a pixel differs when its colour is past `THRESHOLD`
(0.1), with anti-aliased edges not counted; the pictures are the same when the size is the same
and **no more than `MAX_CHANGED_PIXELS` pixels differ**. Otherwise the old file is left untouched,
so re-running changes nothing in git.

The ceiling is a count, not a share of the picture: a share (once 99.9% had to match) lets a
real change hide in a big picture, as a word changed in a text was 0.07% of its pixels. The count
is set just above what the scenes differ by when they are made twice on unchanged code (the
measurement and its date are by the constant). A scene whose own noise is higher says so
(`maxChanged` on the scene), with why.

`SEEYOURAI_MEDIA_DIFF=<folder>` writes, for each picture that changed, where it changed (in
red) and the old picture beside it.

## Add or change a picture

A pull request that adds or changes a picture in `docs/media` adds or changes its scene in the
same pull request. `tests/media-scenes.test.ts` fails on a picture with no scene, and on a
scene whose file is not there.

1. Add a scene to `scenes/<group>.ts` (and the group to `scenes.ts` if it is new). New example
   data goes in a stage; a new stage is an entry in `stages.ts` and a file in `stages/`.
2. `bun run media <name>`, then look at `docs/media/<name>.webp`.
3. Before pushing, `bun run media --check-churn`: it lists any changed picture that looks the
   same as on `origin/main` (bytes changed, nothing visible). Put those back with
   `git checkout origin/main -- docs/media/<file>`. It is a local step: CI has no webp tools.

Pictures that are frames of a video are not made here; they are in `SKIPPED` with what makes
them (`examples/demo/record`, or the film, which is cut outside this repo).
