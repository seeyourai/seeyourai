// The pure parts of the board that the dashboard's pages draw with: the words for a card's link and the shapes of a feed line.
// Nothing here may import a node: module, so a page can use it (tests/board-door.test.ts checks).

export { cleanLabel, linkWords, MAX_LABEL, MAX_URL, normalizeLinkUrl, type LinkWords } from './links.ts'
export { FEED_KINDS, type FeedBy, type FeedEvent, type FeedKind, type LearningChange } from './feed-event.ts'
