// The browser an agent and its owner share on the canvas. The rest of the code needs almost nothing from it: the dashboard draws the
// notes pinned on a page. Pure, so the dashboard page can import it. Everything that runs a browser is in ./app.ts, which only the
// program that puts the pieces together uses (tests/layers.test.ts).

export { MAX_NOTE_CHARS, type PinView } from './notes.ts'
