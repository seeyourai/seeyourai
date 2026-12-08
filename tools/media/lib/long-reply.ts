// The made-up reply the call-screen pictures show in full. A scene file imports this (it must not
// import stages/home.ts: that would pull the server into the browser typecheck). The talk-caption
// stage writes the same words as helperbot's last line.

/** What helperbot says last on the `long-caption` stage: a sample run, more than two lines on the call screen. */
export const LONG_CALL_REPLY = 'The sample run on demo-host finished cleanly. helperbot opened the checklist, found twelve rows, and the filter for open items left four. I added Alex\'s note on the tomato beds, saved it, and reloaded: the note was still there. The export wrote a small file and the totals matched the rows on screen. Nothing failed. The run took about two minutes, and the last line on the checklist reads done. I will ping you if tomorrow\'s 07:30 check finds a dry bed.'
