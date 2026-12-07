// How a chat thread is read in pages. Pure constants, shared by the server (commands/chat.ts,
// chat-ws.ts) and the page (ui/useChatThread.ts), so the two cannot drift apart.

/** Messages a page of older history holds when the request does not say. */
export const PAGE_DEFAULT = 50
/** The most messages one request may ask for. */
export const PAGE_MAX = 200
/** Messages the page reads when it opens (and again on each refresh), and the socket replays on open. */
export const FIRST_LOOK = 100
