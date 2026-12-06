# The canvas: a pane the bot fills

A pane beside the conversation (filling the screen on a phone) that **the bot** sets, changes and
can read back. You look at it while you talk; the chat is not interrupted, and what you
tap on it comes back to the bot as a message. It is on the Talk page and on a bot's Chat
tab, and it is not there at all until the bot puts something up.

![A bot's Chat with its canvas beside it: two numbers and three things to tap](media/canvas-a2ui-desktop.webp)

## The tool

Every bot on the web channel has one tool, `canvas`:

| action | does |
| --- | --- |
| `show` | puts something up. Exactly one of `view` or `a2ui` (below), and an optional `title` |
| `read` | what is showing (the view path or the A2UI messages, and when it was set), and your last 20 taps on it |
| `clear` | empties the canvas and hides the pane |

The tool's own description tells the bot how to use it well: say aloud what you put up,
keep it glanceable (a heading and a few big items, not a page of text), prefer `view` for
anything the dashboard already has.

## Two kinds of content

**`view`**: a page of this same dashboard, as a path, such as `/bot/<name>/board` or
`/schedules`. It is shown in a frame of the dashboard with its own chrome (sidebar, top bar,
tab bar) taken away. Only real pages are accepted: a view can never be a URL, a host, a
`..` path or a script. `/talk` (a canvas inside a canvas), `/terminal`, `/setup` and
`/access` are not allowed.

![The canvas showing the bot's Board](media/canvas-view-desktop.webp)

**`a2ui`**: a list of [A2UI 1.0](https://a2ui.org) messages (`createSurface`,
`updateComponents`, `updateDataModel`), drawn by the dashboard's own components. There is no
HTML and no script. The components are `Text`, `Image`, `Row`, `Column`, `List`, `Card`,
`Tabs`, `Divider`, `Button` and one of our own, `Metric` (a label, a big value, an optional
small note). Ids are identifiers: letters, digits and `_`, no dashes. The messages may be up
to 256 KB; the bot is told plainly when they are not valid, and nothing is stored.

An `a2ui` show that has a `createSurface` starts the canvas over. One with only
`updateComponents` or `updateDataModel` changes what is showing, in place.

Images are `https:` addresses or paths of the dashboard; nothing else (no `data:`, no
`http:`). There are no links in text, and no function calls.

![The same canvas on a phone: it fills the screen, with the last message in one line above the message box](media/canvas-a2ui-phone.webp)

## What a tap sends

A `Button` on the surface carries an action `{ event: { name, context } }`. Tapping it tells
the bot, as a message from you in the same conversation:

```
[canvas tap: open on b2 — {"item":"dentist"}]
```

That is `[canvas tap: <name> on <component id> — <context as JSON>]`. The same tap twice
within half a second is one message. A tap only counts for what is showing now: a button of
a surface the bot has since replaced is refused. Pages shown as a `view` report no taps.

![After a tap: the bot was told, and the conversation shows it as a slim line](media/canvas-tap-desktop.webp)

In the conversation the message the bot reads is shown as a slim line, not a bubble:
"Tapped: Confirm the dentist" (the Button's own words, when the canvas still has that Button,
else the event's name, "Tapped: open"). Only the exact message above is shown that way; the
text is stored and sent to the bot unchanged.

## On a phone

A phone shows one thing at a time. While the bot has something up and you have not closed it, the
**canvas fills the screen**: a thin header (its title, who set it and when, **Chat**, and ✕), the
content scrolling below it, the conversation's last message as one line (who and the text; tap it
for the chat), and the page's own message box, with its mic on the Talk page, under that. Buttons
are full-width rows at least 44 px high, and text is no smaller than the chat's.

![On a phone, Chat: the conversation, with a chip that goes back to the canvas](media/canvas-chat-chip-phone.webp)

**Chat** shows the conversation, and a chip at the top of it, "Showing: *title*", flips back. A new
show from the bot (anything that changes the canvas) brings the canvas back up. The choice is kept
only while the page is open. On Talk with the buddy made big (or the mic on) the canvas is a short
pane above the buddy instead, so the buddy and its mic stay where they are.

![A tap on a phone: the conversation shows what was tapped as a slim line](media/canvas-tap-phone.webp)

![A page of the dashboard as the canvas on a phone](media/canvas-view-phone.webp)

## Closing it

The ✕ on the pane hides it on this device until the bot shows something new.

## How it works

The bot's `canvas` tool writes `canvas.json` in its `channels/<bot>/web/` folder. The
dashboard sends the page what changed on the chat socket it already has. Taps go to
`POST /api/bot/<name>/canvas/action`, and `GET /api/bot/<name>/canvas` is what the page reads
when it opens. Both need the same access as the chat.

## Not there yet

Pages written by the bot as HTML; a live view of a browser; several, named or saved
canvases; charts; taps inside a framed `view`; a light theme (the dashboard has only the
dark one); a canvas for a bot on another computer; local-model bots (they have no tool for it
yet).
