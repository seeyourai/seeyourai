# The canvas: a pane the agent fills

A pane beside the conversation (filling the screen on a phone) that **the agent** sets, changes and
can read back. You look at it while you talk; the chat is not interrupted, and what you
tap on it comes back to the agent as a message. It is on the Talk page and on an agent's Chat
tab, and it is not there at all until the agent puts something up.

![An agent's Chat with its canvas beside it: two numbers and three things to tap](media/canvas-a2ui-desktop.webp)

The canvas is for bigger things to look at: a dashboard page, numbers, pictures. A plain
decision ("post this now?") goes in the conversation itself, as a card the agent posts with its
`ask` tool; see [Decision cards in the chat](#decision-cards-in-the-chat).

## The tool

Every agent on the web channel has one tool, `canvas`:

| action | does |
| --- | --- |
| `show` | puts something up. Exactly one of `view` or `a2ui` (below), an optional `title`, and optional `controls` for `view: "browser"` |
| `read` | what is showing (the view, any browser controls, or the A2UI messages, and when it was set), and your last 20 taps on it |
| `clear` | empties the canvas and hides the pane |
| `resolve_note` | marks one of the agent's own notes on the live browser view as dealt with (`note` is its number). Its pin goes away. |
| `open` | switches the main dashboard for people currently viewing the agent's chat. Set `main_view` to `board`, `board-timeline`, `schedules`, or `activity`. The Back chip returns them to their conversation. It reaches only viewers connected to the chat at that moment (never a page that opens later), never during a live call, and at most once every 5 seconds per agent. |

On the wire, `open` writes `navigation: { view, rev }` into `canvas.json` (`rev` counts requests). The chat
socket's `canvas` frame then carries `openView` once, to sockets already connected; a connection's first
snapshot never carries it. A `rev` that differs from the one a socket last saw counts as new, so a
recreated `canvas.json` (which counts again from 1) still works.

The tool's own description tells the agent how to use it well: say aloud what you put up,
keep it glanceable (a heading and a few big items, not a page of text), prefer `view` for
anything the dashboard already has.

## Two kinds of content

**`view`**: a page of this same dashboard, as a path, such as `/bot/<name>/board` or
`/schedules`. It is shown in a frame of the dashboard with its own chrome (agent list, top bar,
tab bar) taken away. Only real pages are accepted: a view can never be a URL, a host, a
`..` path or a script. `/talk` (a canvas inside a canvas), `/terminal`, `/setup` and
`/access` are not allowed.

![The canvas showing the agent's Board](media/canvas-view-desktop.webp)

**`view: "browser"`** shows the agent's [live browser](BROWSER.md). To dock buttons above
the frame, include `controls` in the same call:

```json
{
  "action": "show",
  "view": "browser",
  "title": "Example slides",
  "controls": [
    { "id": "prev", "label": "Prev" },
    { "id": "next", "label": "Next", "variant": "primary" },
    { "id": "slide-4", "label": "Jump to slide 4" }
  ]
}
```

Use up to six buttons. Each has a unique `id` of 1–64 ASCII letters, digits, underscores or
hyphens, a single-line `label` of up to 64 characters, and an optional `variant` of
`primary`, `secondary`, or `outline` (the default). The bar scrolls sideways if it runs
out of room. A tap sends the agent an ordinary canvas tap message, such as
`[canvas tap: browser_control on slide-4]`. Each tap is delivered, including quick repeats,
and the agent decides what to do with the button id.

The buttons stay active between taps. A new list replaces them, omitting `controls` on a
browser update keeps them, and `controls: []` removes them while keeping the browser up.
Switching to other canvas content or clearing the canvas removes the bar.

![Example slides with a row of agent controls above the live browser on a phone](media/browser-controls-phone.webp)

**`a2ui`**: a list of [A2UI 1.0](https://a2ui.org) messages (`createSurface`,
`updateComponents`, `updateDataModel`), drawn by the dashboard's own components. There is no
HTML and no script. The components are `Text`, `Image`, `Row`, `Column`, `List`, `Card`,
`Tabs`, `Divider`, `Button` and seven of our own:

| component | props | what it is |
| --- | --- | --- |
| `Metric` | `label`, `value` (a string), `delta`, `trend` (`up`, `down`, `flat`), `deltaTone` (`good`, `bad`, `neutral`), `note` | a stat tile: a big number, its change with an arrow (green when good news, red when bad; without `deltaTone` up is good) |
| `Bars` | `items` of `{label, value, note?}` (up to 40), `max`, `unit` | a number per line drawn as a bar, as long as the value is of the largest (or of `max`); no charting library |
| `Badge` | `text`, `tone` | a small status label |
| `Item` | `title`, `description`, `badge`, `tone` | a light row for a thing and its state |
| `Link` | `url` (https only, written out, never a data binding), `text` | a link that opens in a new tab, with no opener and no referrer |
| `Section` | `title`, `eyebrow`, `description`, `children` | a titled group |
| `Markdown` | `text` (up to 16000 characters, written out, never a data binding) | a document: headings, lists, tables, code blocks and https links and https pictures, drawn by the same safe renderer as the chat. No HTML: markup in the text is shown as text. |

`Text` also takes the heading variants `h1` to `h5` (A2UI 0.9's names; 1.0's basic catalog has
only `body` and `caption`), and `usageHint` (0.8's name for the same); a bare https address in a
Text is drawn as a link. A `Card` may have a `title` and a `description`. Tones are `outline`,
`brand`, `ok`, `info`, `warn`, `attention` and `dashed`. Ids are identifiers: letters, digits
and `_`, no dashes. The messages may be up to 256 KB; the agent is told plainly when they are not
valid, and nothing is stored.

An `a2ui` show that has a `createSurface` starts the canvas over. One with only
`updateComponents` or `updateDataModel` changes what is showing, in place.

Images are `https:` addresses or paths of the dashboard; nothing else (no `data:`, no
`http:`). Links are `https:` only, and open in a new tab; there are no function calls.

![The same canvas on a phone: a bottom sheet over the conversation](media/canvas-a2ui-phone.webp)

## What a tap sends

A `Button` on the surface carries an action `{ event: { name, context } }`. Tapping it tells
the agent, as a message from you in the same conversation:

```
[canvas tap: open on b2 — {"item":"dentist"}]
```

That is `[canvas tap: <name> on <component id> — <context as JSON>]`. The same A2UI tap twice
within half a second is one message. A tap only counts for what is showing now: a button of
a surface the agent has since replaced is refused. Pages shown as a `view` report no taps.

![After a tap: the agent was told, and the conversation shows it as a slim line](media/canvas-tap-desktop.webp)

**Several answers before you redraw.** A tap locks only what it answered: the tapped Button shows as
sent (a spinner and a heavier border), the other Buttons held by the same Row or Column are turned off,
and every other Button stays tappable. Each tap is its own message to the agent, in order. A Button
directly under `root` locks only itself. A new `createSurface` clears all of this; an `updateComponents`
clears it for the Buttons (or groups) it changed or removed, and the rest keep theirs. After a minute
with no answer a group can be tapped again. So put the Buttons of one question in their own Row or Column.

![Two of three questions answered, one after the other: the first two groups are settled, the third is free](media/canvas-questions-two-phone.webp)

In the conversation the message the agent reads is shown as a slim line, not a bubble:
"Tapped: Confirm the dentist" (the Button's own words, when the canvas still has that Button,
else the event's name, "Tapped: open"). Only the exact message above is shown that way; the
text is stored and sent to the agent unchanged.

## Notes on the live browser view

While you have taken over the live browser view (`view: "browser"`), **Add a note** lets you tap a spot on
the page and write a short note there. The tap does not reach the page; with the switch off, taps work as
before. Sending the note tells the agent, in the chat thread that is open, as two lines: yours
(`[canvas note #1: "Is this date still right?"]`), and one that quotes the page (its address, title, the spot
in the page's CSS pixels, how far it was scrolled, and a short selector and text of the element under it, each
cut to 120 characters). That second line is data from a website, labelled as such, with control characters
stripped, and is never written as your words. The address loses its query and fragment unless you tick to keep
them. The value of an input is never read, and for a password or payment field no text is sent at all.

A numbered pin stays on the picture at that spot of that page: it moves as the page scrolls and is hidden on
another page. It goes when the agent calls `canvas` with `resolve_note` and the note's number (an agent can
resolve only its own notes), or when you remove it from the pin. A note is at most 500 characters and a view
keeps at most 20 live notes; a new one is refused until one is resolved or removed. Anyone who may control
the live view may add a note, and no one else.

## On a phone

On a desktop the canvas is a card beside the conversation. On a phone it is a **bottom sheet**
(the dashboard's Drawer) over the conversation, its content scrolling inside. It is its own layer: a
lighter surface than the chat, an orange line along its top edge, a "Canvas" label before the title.
It rests in one of three places:

| Place | What it is |
| --- | --- |
| **Peek** | a slim strip just above the message box: the grab bar, "Canvas" and the title. The chat is fully usable above it and the message box is never covered. |
| **Half** | most of the screen, the chat still showing above it, a little dimmed. A canvas the agent puts up opens here. |
| **Full** | nearly the whole screen, under the top bar. |

![The sheet at half: grab bar, Canvas label, Refresh, the chevron and Close](media/canvas-a2ui-phone.webp)

**Drag the title bar** (the grab bar and the line of title under it) and the sheet follows your finger
and settles at the nearest place; a quick flick goes to the next one. Content inside scrolls as
usual. Tap the grab bar or the strip to swap peek and half. For anyone who does not find the drag,
the **chevron** in the bar says it in words: it collapses the sheet to the strip, and on the strip it
opens it again. Escape comes down one step. The ✕ closes the canvas until the agent shows a new
item. Updates to the same item leave it closed, including after a reload. Buttons in the canvas are
full-width rows at least 44 px high.

![Dragged up to full](media/canvas-sheet-full-phone.webp)

![Collapsed: a strip above the message box, the chat in full above it](media/canvas-sheet-peek-phone.webp)

The page behind stays usable (the sheet is not modal, and its dim lets every tap through). Where
the sheet rests is kept only while the page is open.

When the agent puts up **another canvas while the sheet is a strip**, it does not jump open over what
you are doing: it stays a strip and says **New**. Opening the sheet (or moving it) is seeing it.

![The agent showed another canvas: the strip says New](media/canvas-sheet-new-phone.webp)

### After a tap

An A2UI tap is sent to the agent and the page says so at once: the tapped button shows a spinner, and a line stays at the foot
of the sheet at half and full (not under the scrolled content):
`Sent: "Confirm the dentist" · waiting for helperbot…`. A second tap on the same button sends nothing
(see above for several questions). It ends when the agent changes the canvas. If nothing changes within
a minute the line says "No answer yet. You can tap again." and the button comes back.

![Right after a tap: the pressed button and the status line](media/canvas-pending-phone.webp)

![A tap on a phone: the conversation shows what was tapped as a slim line](media/canvas-tap-phone.webp)

### On a call

During a Live call the canvas stays with the conversation. While the avatar is the circle, it is the
same sheet on a phone, or the card beside the thread on a wide screen. Expand the avatar and the canvas
takes that tile, like a shared screen: the agent becomes a small circle in the corner, and Hide leaves
a Show canvas button on the tile. Hang up, mute and expand stay in the pill. On the go, the canvas is
that page's own panel (not the sheet), from under the top line down to the controls, and Hide gives the
big avatar back with the Show canvas button clear of those controls.

![A call with a canvas up](media/canvas-call-phone.webp)

![A call with the canvas hidden](media/canvas-call-hidden-phone.webp)

Wide screens show the same tile beside the chat: ![The same on a wide screen](media/canvas-call-desktop.webp)

![A page of the dashboard as the canvas on a phone](media/canvas-view-phone.webp)

## Decision cards in the chat

The web channel's `ask` tool puts one question into the conversation as a card, like a message:
the question as its heading, an optional line of context, up to three lettered choices (A, B, C)
and a quiet "Something else" that only puts the cursor in the message box. It is saved in the
thread, so it stays in the history next to what it is about. While it is the newest message the
message box reads "Answer, or say anything else".

```json
{"thread":"voice","question":"Post this to the garden club newsletter now?","context":"It goes out to the 140 members on the club list.","choices":["Yes, post it","Make changes first"],"recommended":"A"}
```

A tap reaches the agent as the person's message, replying to the card: `[card answer: A. Yes, post it]`.
Typing a message instead answers the card too. Once answered, the card shows the answer and its
buttons are off; the dashboard takes one answer per card (`POST /api/chat/<bot>/threads/<thread>/answer`
with `{ card, choice }`, 409 once answered).

![A decision card in the chat on a phone: the question, a line of context, choices A and B, Something else](media/chat-decision-phone.webp)
![The same card after tapping A: the answer marked, the buttons off](media/chat-decision-answered-phone.webp)
![A decision card in the chat on a desktop](media/chat-decision-desktop.webp)

## A decision card on the canvas

For a decision with numbers to look at, a canvas card can hold them.

The agent's tool description and the built-in skill give every agent the same rules for a card:
one heading (the question), at most two short facts (best a before/after pair of Metrics),
one line of what the main button does, a link to what it is about, and at most three Buttons
with exactly one primary. The reasons go in the chat, not on the card.

![A decision card on a phone: the question as a heading, before and after, what Yes does, a link, one main button](media/canvas-decision-phone.webp)

```json
{"action":"show","title":"One decision","a2ui":[{"version":"1.0","createSurface":{"surfaceId":"decide"}},{"version":"1.0","updateComponents":{"surfaceId":"decide","components":[{"id":"root","component":"Column","children":["q","sizes","what","link","choices"]},{"id":"q","component":"Text","variant":"h2","text":"Should new releases ship a smaller download?"},{"id":"sizes","component":"Row","children":["now","after"]},{"id":"now","component":"Metric","label":"Today","value":"61 MB","weight":1},{"id":"after","component":"Metric","label":"With the change","value":"38 MB","delta":"−38%","trend":"down","deltaTone":"good","weight":1},{"id":"what","component":"Text","text":"Yes compresses the next release. First start is about 0.2 s slower."},{"id":"link","component":"Link","text":"See the change (pull request 42)","url":"https://example.com/pull/42"},{"id":"choices","component":"Row","children":["yes","no"]},{"id":"yes","component":"Button","variant":"primary","child":"yest","action":{"event":{"name":"decide","context":{"change":"compress","answer":"yes"}}}},{"id":"yest","component":"Text","text":"Yes, ship it smaller"},{"id":"no","component":"Button","child":"not","action":{"event":{"name":"decide","context":{"change":"compress","answer":"no"}}}},{"id":"not","component":"Text","text":"Not now"}]}}]}
```

![The same card in the light theme, beside the conversation](media/canvas-decision-light-desktop.webp)

## Two things worth asking an agent for

Both are the exact input of the `canvas` tool; the data is invented. An agent builds them from its
board (`seeyourai board list --all --bot <name>`, or the dashboard's `/api/board/work`).

**What is everyone working on**: per agent, the card In Progress, the next three in its queue, and
what waits on you.

![What everyone is working on, on a phone](media/canvas-work-phone.webp)

```json
{"action":"show","title":"What everyone is working on","a2ui":[{"version":"1.0","createSurface":{"surfaceId":"work"}},{"version":"1.0","updateComponents":{"surfaceId":"work","components":[{"id":"root","component":"Column","children":["card0","card1"]},{"id":"card0","component":"Card","child":"col0"},{"id":"col0","component":"Column","children":["now0","nexth0","next0","wait0_0"]},{"id":"now0","component":"Item","title":"helperbot","description":"Order new soil sensor batteries","badge":"In progress","tone":"ok"},{"id":"nexth0","component":"Text","variant":"caption","text":"Next in its queue"},{"id":"next0","component":"Text","text":"1. Check the smoke alarms\n2. Order a new watering can\n3. Renew the library books"},{"id":"wait0_0","component":"Badge","tone":"attention","text":"Waiting on you: Pick the plumber"},{"id":"card1","component":"Card","child":"col1"},{"id":"col1","component":"Column","children":["now1","nexth1","next1","wait1_0","wait1_1"]},{"id":"now1","component":"Item","title":"researchbot","description":"Summarise the energy tariffs","badge":"In progress","tone":"ok"},{"id":"nexth1","component":"Text","variant":"caption","text":"Next in its queue"},{"id":"next1","component":"Text","text":"1. Compare two heat pump quotes\n2. Find the boiler manual"},{"id":"wait1_0","component":"Badge","tone":"attention","text":"Waiting on you: Choose which tariff to switch to"},{"id":"wait1_1","component":"Badge","tone":"attention","text":"Waiting on you: Approve the survey budget"}]}}]}
```

**Throughput**: cards finished a day for the last seven days, and a rough "at this pace the queue
takes N days" (the queue divided by the average a day).

![Throughput, on a phone](media/canvas-throughput-phone.webp)

```json
{"action":"show","title":"Throughput, last 7 days","a2ui":[{"version":"1.0","createSurface":{"surfaceId":"pace"}},{"version":"1.0","updateComponents":{"surfaceId":"pace","components":[{"id":"root","component":"Column","children":["tiles","bars","pace"]},{"id":"tiles","component":"Row","children":["finished","rate","queued"]},{"id":"finished","component":"Metric","label":"Finished","value":"23","note":"in 7 days","weight":1},{"id":"rate","component":"Metric","label":"A day","value":"3.3","weight":1},{"id":"queued","component":"Metric","label":"Queued","value":"11","weight":1},{"id":"bars","component":"Bars","unit":"done","items":[{"label":"Mon","value":2},{"label":"Tue","value":4},{"label":"Wed","value":3},{"label":"Thu","value":5},{"label":"Fri","value":4},{"label":"Sat","value":1},{"label":"Sun","value":4}]},{"id":"pace","component":"Text","text":"At this pace the queue takes about 3 days."}]}}]}
```

Desktop pictures: [work](media/canvas-work-desktop.webp), [throughput](media/canvas-throughput-desktop.webp).

## Is it current?

A canvas shows its age in the header ("just now", "7 min ago", "2 h ago") and the age keeps counting
while the page is open. Once it is more than **10 minutes** old, a calm mark says so: "From 2 h ago ·
may be out of date". **Refresh** is always there: it sends the agent one message on the same conversation,
`[canvas] Please refresh the canvas "<title>" with current data.` (shown in the chat as a slim line,
"Asked for a refresh"; the title is cleaned and cut at 80 characters). The agent redraws the canvas
and the new one replaces the old. While it waits, the pane says "Updating…" and the button is off; if
no new canvas arrives within 2 minutes it says "No update yet". The canvas only ever changes when the
agent draws it: Refresh asks, it does not fetch anything itself.

![A two-hour-old canvas on a phone: the mark, and Refresh](media/canvas-stale-phone.webp)

![The same beside the conversation](media/canvas-stale-desktop.webp)

## Closing it

The ✕ on the pane hides it on this device until the agent shows something new.

## How it works

The agent's `canvas` tool writes `canvas.json` in its `channels/<agent>/web/` folder. The
dashboard sends the page what changed on the chat socket it already has. Taps go to
`POST /api/bot/<name>/canvas/action`, and `GET /api/bot/<name>/canvas` is what the page reads
when it opens. Both need the same access as the chat.

## Not there yet

Pages written by the agent as HTML; a live view of a browser; several, named or saved
canvases; line or area charts (there are bars); taps inside a framed `view`; a canvas for an agent on another computer; local-model agents (they have no tool for it
yet).
