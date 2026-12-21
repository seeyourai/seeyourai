// The canvas: what an agent shows beside the chat (a page, cards with buttons, the shared browser), and the taps that come back.
// Pure, so the dashboard page can import it. What reads and writes it on disk is in ./app.ts, which only the program that puts the
// pieces together uses (tests/layers.test.ts).

export {
  applyClear, applyShow, BROWSER_CONTROL_EVENT, BROWSER_CONTROL_SURFACE, CANVAS_FILE, type CanvasState, emptyCanvas,
} from './canvas.ts'
export { CANVAS_CATALOG_ID, CANVAS_COMPONENTS, DELTA_TONES, linkParts, safeLinkUrl, TEXT_VARIANTS, TRENDS, validateA2ui } from './a2ui.ts'
export { type CanvasView, isCanvasView } from './navigation.ts'
export { checkViewPath, embedSrc } from './view.ts'
