# Dashboard UI: moving to shadcn/ui

The dashboard (`src/ui/`) started as a proof of concept: hand-written CSS in `src/ui/styles.css`
(about 1,250 lines) and home-made components. It is moving onto
[shadcn/ui](https://ui.shadcn.com), so pages are put together from one set of established,
accessible components instead of each page setting its own spacing. The first page done is a
card's page (`components/TaskPage.tsx`).

## What is in place

- `components.json`: shadcn's config, style `radix-nova` (Radix primitives), Tailwind v4, aliases
  `@/components/ui` = `src/ui/components/ui/` (the `@/*` path in `tsconfig.json` points at `src/ui/`).
- `src/ui/components/ui/`: the components, made by the CLI and then owned here. Add one with
  `bunx shadcn@4.24.1 add <name>` (pin the version; `--overwrite` only when a file is unchanged).
  The CLI writes the file and adds its packages; pin those to exact versions in `package.json`.
  Edits made to a generated file (the brand's Button variants, Badge tones, Card corners) are noted
  at its top, so a re-generated file is checked against them.
- `src/ui/tailwind.css`: shadcn's colour tokens and radius scale, mapped onto the custom properties in
  `styles.css`'s `:root` (the one place colours are defined), `tw-animate-css`, shadcn's custom
  variants (`src/ui/vendor/shadcn-tailwind.css`), `dark:` always on, and a reset for elements with
  a `data-slot` only (shadcn's components, and ours), so pages not yet moved are untouched.
- Ours, built on them: `components/Section.tsx` (`Section`: title row with an optional note and
  action, the standard gap to its content; `SectionStack`: the standard space between sections) and
  `components/PropertyList.tsx` (label/value rows in a card; a row that can change opens its choices).

## Old → new

| Old (styles.css / home-made) | New |
| --- | --- |
| `.btn` | `<Button>` (default: the orange → pink gradient) |
| `.btn.ghost` | `<Button variant="outline">` |
| `.btn.quiet` | `<Button variant="quiet">` |
| `.btn.slim` / `.btn.big` | `size="sm"` / `size="lg"` |
| `.btn.danger`, `.btn.danger-fill` | `<Button variant="destructive">` |
| a bare `<button>` styled by hand | `<Button variant="ghost">` (or `size="icon"`) |
| `.card` | `<Card>` (+ `CardHeader`/`CardContent` where it has a title) |
| `.field`, `textarea.field` | `<Input>`, `<Textarea>`; `<Label>` for a visible label |
| `.pill`, `.tag`, `.bd-who`, `.bd-label`, `.bd-pri`, status chips | `<Badge>` with a variant (`outline`, `brand`, `ok`, `info`, `warn`, `attention`, `dashed`) |
| `.h2` + `.row.between` heading rows, `basics.tsx` `Section` | `Section` (`components/Section.tsx`) |
| label/value rows (the old `.tk-row`) | `PropertyList` + `Property` |
| list rows in a bordered box | `<Card>` + `ItemGroup` / `Item` |
| hand-made menus (`.menu-panel`, `.tk-menu-list`) | `DropdownMenu` |
| hand-made overlays, the phone Menu | `Sheet` (side panel) or `Dialog` |
| segmented tabs (`.bot-tab`, `.tl-seg`) | `Tabs` |
| checkbox toggles that mean on/off | `Switch` |
| `<select className="chip">` | `Select` |
| `Disclosure.tsx` | stays for now; shadcn's `Collapsible` when it moves |

Tailwind names: `accent` is now shadcn's (a hover surface, `bg-accent`); the brand orange is
`brand` (`text-brand`, `bg-brand`, CSS `var(--brand)`). `accent-from` / `accent-to` are unchanged.

## Order for the rest, with a rough size

Each step is one PR: move the page, delete the CSS that has no user left, regenerate its pictures
(`bun run media <scene>`), and `bun run media --check-churn` shows nothing outside that page.

1. ✅ **Board** (done: `BoardTab.tsx`, the `.bd-*` rules; it shares `PriorityChip` and the chips with the card's
   page): small, ~300 lines of TSX, ~45 rules.
2. ✅ **More** (done: `MoreView.tsx`, and the app row in `AppNotice.tsx`; of its small pages only Access, for its buttons and fields; Links, Computers, Capacity, Usage and Insights are still to do) and the small pages it lists (Links, Computers, Access, Capacity,
   Usage, Insights): small each; mostly `Card`, `Section`, `PropertyList`, `Badge`.
   ✅ **Activity** (done: `ActivityView.tsx` and `ActivityFeed.tsx`, which is also a bot's Activity tab): the Work/Messages
   switch is `Tabs`, the chart a `Card`, the rows `Item`s in a `Card` with `Badge` tags, the bot picker a `Select`,
   "Problems only" and "Show routine" `Switch`es, the kinds `Button`s. The `.act-*` rules and `.tl-switch`/`.tl-seg` are gone;
   `act-row`, `act-text`, `act-bar` and `is-problem` stay as marker class names the media scenes look for.
   ✅ **The Work timeline** (done: `Timeline.tsx`, which the Board's Timeline tab and the card page also show): a `Card` of
   `Item`s per day, the "by" tag a `Badge`, Details and Load older `Button`s. The `.tl-*` rules are gone; `tl-row`,
   `is-status`, `tl-expand`, `tl-details` and `tl-bot` stay as marker class names the media scenes look for.
3. ✅ **Schedules** (done: `ScheduleDetailView.tsx`, `AgendaView.tsx`, `GridView.tsx`, and the List/Week switch in
   `AppLayout.tsx`): the switch is `Tabs`, the filters `Button` chips with a `Switch` and an `Input`, the rows `Item`s in a
   `Card`, a schedule's facts a `PropertyList`, the headings `Section`s. The `.sd-*`, `.run-*` rules, `.row-link`, `.item`,
   `.sched-*` and `.view-switch` are gone; `sd`, `run-row`, `run-name`, `run-mark`, `run-ok`/`run-warn`/`run-err`,
   `row-link` and `go` stay as marker class names the tests and media scenes look for.
   ✅ **The small pages** (done: `LinksView.tsx`, `NotificationsView.tsx`, `AppearanceView.tsx`, `NotifyRow.tsx`, `ThemeRow.tsx`,
   `PushRow.tsx`, the notes on `RemoteBotPage.tsx`): the page titles are plain `h1`s (no `.ph` row with a margin hack), the
   Turn on / Turn off / Allow / Turn on notifications buttons are `Button variant="quiet"`, the × on Home's offer rows and the
   theme toggle are ghost icon `Button`s, the four theme choices are `Button`s (`role="radio"`, the chosen one `outline`), Home's two
   offer rows are `Card size="sm"`, the "another computer" notes (`RemoteNote`, the old-version line) are Tailwind text. Not
   touched: the rows these pages show that were already `Card` + `Item` (reply sound, call speed, per-agent notify, About, the
   app notice). `.ph`, `.grid.cols2`, `.small`, `.muted` and `.btn` stay: Home and the chat still use them.
   ✅ **Usage, Capacity and Insights** (done: `UsageView.tsx`, `CapacityView.tsx`; `InsightsSection.tsx` was already on `Card`, `Section`,
   `Button` and `Progress`): the ranked rows, plan meters and headers are Tailwind flex and text instead of `.row`, `.list`, `.small`,
   `.muted`, `.tiny`, `.faint` and `.mono-sm`, and the bars are one `Bar` (`components/Bar.tsx`) that keeps the data-driven `--w` width.
   The `.bar` rules are gone. `.row`, `.list`, `.small`, `.muted`, `.tiny`, `.faint`, `.mono-sm`, `.chips`, `.grid.cols*`, `.stat` and `.dot`
   stay: Home, the cost chart and the chat still use them. Pictures are unchanged by this step.
4. ✅ **Home** (done: `HomeView.tsx`, `WorkSections.tsx`, `HomeUpdate.tsx`, `Disclosure.tsx`, and `PermissionNotice.tsx`, which shared the
   banner): every button is a `Button` (links as `Button asChild`), the broken mark a `Badge`, the "Needs you", "can update" and
   "skips all permission checks" banners one `AttentionCard` (a `Card` edged in the tone's colour, `components/AttentionCard.tsx`),
   the work lines Tailwind, the fold's header a ghost `Button` with the alert count a `Badge`. The `.attn*` and `.wq-*` rules are
   gone; `wq-head`, `wq-bot`, `wq-card`, `wq-list`, `wq-numbered` and `wq-more` stay as marker class names the tests look for.
   `.btn`, `.tag` and `.small` stay for the pages not yet moved.
5. ✅ **A bot's page** (done: the frame, `BotTabs.tsx`'s tab row, `BotHelp.tsx` and the banner in `BotAdmin.tsx`, and
   `BotStatus` in `bot-parts.tsx`; the Settings and Memory tabs and the Stop/Restart card moved earlier, and Activity and
   Schedules reuse moved components): the tab row is `Tabs` in the line style with each trigger the page's own link
   (`TabsTrigger asChild`, so cmd-click and Back still work), the "needs you" help a `Card` with a `Badge` and `Button`s, the
   banner a `Card` only when the bot is stopped or stuck, the status word a `Badge`. The `.bot-tab*`, `.bot-help*`
   and `.bot-banner` rules are gone; `bot-tabs`, `bot-tab`, `on`, `bot-tabs-row`, `bot-tabs-end` and `bot-tag` stay as marker
   class names the media scenes and tests look for. Still on old classes in the page, by design: `.small`, `.muted`, `.wrap`,
   `.tag` and `.btn`, which other pages use until they move (Home, chat), and the chat tab's notes (`.note`).
6. ✅ **Setup and New bot** (`SetupView.tsx`, `NewBotView.tsx`, `SpeechSetup.tsx`, `ProviderPanel.tsx`): the fields are `Input`
   under a `Label`, the model menu a `Select`, every on/off choice (Thinking off, git sync, Remote Control, Start at login,
   the consent, "Also change BOT_CMD") a `Switch` in a `Toggle` row, the steps and the forms `Card`s, the groups of radios
   `Section`s over `Pick` rows (a native radio, since there is no radio component yet), the buttons `Button`s (links as
   `Button asChild`), the download a `Progress`. `Field`, `FieldError`, `Pick` and `Toggle` live in
   `components/form-parts.tsx`. The `.nb`, `.pick`, `.inset`, `.consent`, `.step*`, `.done-row`, `.answers`,
   `.field.wide`, `.field-err`, `.choice`, `.talk-explainer`, `.speech-*` (but the chat's sticky `.speech-do`) and
   `.bar.busy` rules are gone; `.field` stays for the Telegram panel.
7. ✅ **Chat controls** (done: `ChatThread.tsx`, `chat-media-parts.tsx`, `MediaViewer.tsx`): the message box is `Textarea` (or
   `Input` for the one-line Talk box, `field-sizing-fixed` because the composer sets the height itself), the paperclip, Send
   and "Cancel reply" round `Button`s (44px), the remove (x) on a staged file a small `Button`, the viewer's Save, Close
   and arrows `Button`s (Save is `Button asChild` over the download link) in the viewer's own white-on-dark look. Every
   other control in a chat is a `Button` too: the reaction chips (`size="xs"`, `outline`, rounded full), the react button
   (`icon-xs`, ghost), the picker's Reply, Edit, emoji, Copy and Delete (ghost), the quote header and the event/fold lines
   (ghost, `h-auto`), the picture and album tiles, the video's full-screen button and the text preview's Show more.
   The chips and the event lines keep their compact height on a phone (`min-h-6` / `min-h-0` over the Button's 44px
   floor), as before; the other controls keep the floor. The rules of every converted control are gone from `styles.css`;
   only the react button's hover/touch visibility, the quote and event line's layout inside a bubble and the `.chat-tap`
   overrides stay there. The picker itself (an inline row over a bubble with its own press-outside handling, not a menu)
   and the bubbles stay hand-made, by design. The `.chat-input`, `.chat-send`, `.chat-attach`, `.chat-staged-x`,
   `.chat-replying-x`, `.chat-viewer-btn`, `.chat-viewer-nav`, `.chat-chip`, `.chat-react-btn`, `.chat-quote`,
   `.chat-event-line`, `.chat-album-tile`, `.chat-video-open` and `.chat-img` names stay as marker class names the media
   scenes and tests look for, and `.chat-composer .psdk-mini` (the talk kit's microphone) keeps its round size.
8. ✅ **The app shell** (done: `AppLayout.tsx`, `NavMenu.tsx`; the phone Menu was already shadcn's `Sidebar`, which is a `Sheet`
   on a narrow screen, so it keeps closing on a pick, on Escape and on a tap outside, with focus back on the button): the Menu
   button is `Button` (`size="icon-lg"`, ghost), its "bots need you" count and a row's "waiting" count are `Badge variant="count"`
   (filled brand colour), every row of the menu (the pages, and Back, Forward and Reload) is a ghost `Button` (`asChild` over the
   page link), Sign out is `Button variant="outline" size="sm"`. The `.menu`, `.menu-btn`, `.menu-panel`, `.menu-i`, `.menu-label`,
   `.menu-badge` and `.menu-scrim` rules are gone; those names stay as marker class names the tests and media scenes look for.
   Not touched: Home's layout, the chat, Talk and Call.
9. ✅ **Bot panels and the Terminal page** (done: `BotMemory.tsx`, `BotGroups.tsx`, `BotInstances.tsx`, `CommandInput.tsx`,
   `views/TerminalView.tsx`): the file browser's breadcrumbs, a group's label and its options button, and the instances line
   are ghost `Button`s (same text, `aria-expanded` and test ids); the Terminal's spawn form is `Input` and `Button`, Send and
   Spawn default, Cancel outline, Kill (x) a ghost `icon-xs`; the sessions list, the "Terminal is off" panel and the
   autocomplete list are `Card`; the command box is `Input`, with its own keys (arrows, Tab, Enter, Escape) unchanged. The
   `.pinstar` rule is gone. Not moved: `TerminalRenderer` and the terminal canvas, the session rows (a clickable row, not a
   button), and the "Create the folder" checkbox in `BrainFolderPanel.tsx` (no checkbox in the base set yet; its path box was
   already `Input`).
10. ✅ **The last slice** (done: `TelegramPanel.tsx`, `PicturePicker.tsx`, `OpenInApp.tsx`, `AccessBanner.tsx`, `AppNotice.tsx`,
   `UpdateBanner.tsx`, `WhatsNew.tsx`, `MachinePanel.tsx`, `AttachHint.tsx`): the Telegram section is a `Card` with a `Switch` (on/off),
   `Input` (token, user id), `Button`s (Save, Test connection and Allow default, the remove (x) outline), a `Select` for who may
   message it, and `Badge`s for the "secret" mark and each allowed id (with a ghost `icon-xs` remove button inside). The picture
   picker's avatar tiles and its two "add" tiles are outline `Button`s (`role="radio"` kept, selected look unchanged). The slim
   banner rows' dismiss (x) is a ghost `icon-lg` `Button`, their "Update", "Reload" and "Open in app" actions are `quiet`
   `Button`s, What's new and Check again are outline `sm`, the attach hint's Copy is outline. The `.btn` rules (and `.btn.ghost`,
   `.quiet`, `.slim`, `.big`, `a.btn`) are gone from `styles.css`: nothing uses them.
   Left raw, on purpose: the picker's colour swatches (a round colour dot that is a radio, no base component fits); hidden file
   inputs (`AttachMenu`, `PicturePicker`); the checkboxes and radios in `BrainFolderPanel`, `BotSettings`, `TaskPage` and `form-parts`
   (no checkbox in the base set yet); `Markdown`, `CodeBlock` and `ChatTicks` (their markup is typography or a chat bubble part);
   `PropertyList`'s toggle row, `HelpersSheet` and `RightNow` rows, `ChatSharedSheet` tiles, `GridView`'s day header (whole-row
   tap targets, not buttons in the Button sense); `AccessView`'s three native `<select>`s and `ApproveView`; `talk-header`, `talk-parts`,
   `call-screen`, `call-in-chat`, `call-speed` and `TalkView` (the Talk page and Call are their own surface, tracked apart);
   `BrowserView`'s address box.
   **CanvasPane stays as it is, by decision.** It is already on `Button`, `Badge`, `Card`, `Drawer` and `Resizable`. What an agent
   draws on it (A2UI) is rendered by its own lazy-loaded renderer (`a2ui-entry.tsx`) from a schema the agent writes, which is not our
   component set and must not follow it. The three raw `<button>`s left in the file are the call panel's title bar and the phone
   sheet's drag handle and title bar: full-width tap targets whose size and drag behaviour a `Button` would only fight.

## Learned on the Board and More

- A `Card` is `overflow-hidden`, so inside a flex column it shrinks instead of overflowing: give cards in a
  scrolling list `shrink-0`. A `Card` also has no side padding of its own; a card with text in it sets `px-3`.
- `Tabs` activates on mouse down, not on a script's `.click()`: a media scene clicks with the page's
  locator (`getByRole('tab')`), not `element.click()`.
- `Select` (Radix) shows its choice only through its trigger; the sort pill puts its label in the trigger's
  children. Its trigger is 32px tall, so the page passes `h-10 max-desk:h-11`.
- `Item` puts its media at the top when there is a description (`self-start`); `self-center!` on a
  row of icons that should sit in the middle.
- The chips of a card (priority, who) are one definition, `components/board-chips.tsx`, shared by the Board and the card's page.
  High priority is the `warn` badge; the orange left edge on a high card is gone (it said the same thing).
- The bundle grew about 31 KB of JavaScript (Radix Select and Tabs); the CSS grew 2 KB (more Tailwind utilities, less hand CSS).
- `.bd-meta` and `.bd-blocks` stay in `styles.css` for Home's "waiting on you" rows, until Home moves.

- The generated `ui/tabs.tsx` keys its look off `data-active` and `data-horizontal`, which Radix does not set (it sets
  `data-state="active"` and `data-orientation`): a page that restyles the trigger writes `data-[state=active]:` and
  `group-data-horizontal/tabs:` itself, as the bot page's tab row does, and sets `h-full` on the list (its own `h-8` wins otherwise).

## What does not move

- **The talk/call kit** (`packages/talk-sdk`, classes `psdk-`): other apps install it, so it stays
  plain CSS with no Tailwind (a test checks).
- **The terminal renderer** (`TerminalRenderer.tsx`, `.term-*`): a screen of a terminal, not a page.
- **Markdown** (`Markdown.tsx`, `.md-*`): typography for rendered text, not components.

## The rule from here

Pages are put together from `components/ui` and `Section` / `PropertyList`. A page does not set
its own spacing between parts (no margins on headings, no gaps tuned for one page): if the standard
looks wrong, fix the component. New CSS in `styles.css` needs a reason a component cannot give.
