// What is pure in chat: markers, reactions, edits, receipts, choice cards, search words. No files and no node: imports, so the
// dashboard page uses it as it is, and so does any code that reads a message.

export { ANSWER_HINT, answerWords, type CardState, cardState, checkDecision, type Decision, decisionText, LETTERS, MAX_CONTEXT, openCard, parseDecision, SOMETHING_ELSE, tappedChoice } from './decision.ts'
export { isDeleteLine, isEditLine, withEdits, withoutDeleted } from './edits.ts'
export { HTML_ATTACHMENT_HEADERS, HTML_ATTACHMENT_QUERY, HTML_ATTACHMENT_SANDBOX, htmlAttachmentWarning, htmlAttachmentWindowDoc, isHtmlAttachment, isHtmlAttachmentFrame } from './html-attachment.ts'
export { type Attachment, type ChatPart, MARKER_RE, markerLine, markerName, splitMarkers, stripMarkers } from './markers.ts'
export { FIRST_LOOK, PAGE_DEFAULT, PAGE_MAX } from './page.ts'
export { DEFAULT_REACTION, foldMessages, hasReaction, isDoubleTap, isMessageId, isMessageLine, isReactionEmoji, REACTION_PICKER, reactionsSig, type ReactionSummary, type Tap, toggledReactions, withReactions } from './reactions.ts'
export { type ChatReceipt, cleanReceipt, tickWords, type TurnEnd, type TurnEndStored, withReceipts } from './receipts.ts'
export { isReplyTo, replySnippet } from './reply.ts'
export { type AgentHit, type EveryAgentResult, normalizeQuery, SEARCH_LIMIT, searchableText, type SearchHit, SNIPPET_CHARS, snippetOf, splitSnippet, worthSearching } from './search.ts'
export { type ChatCommand, chatCommandsOf } from './slash-commands.ts'
export { parseSurface, type Surface, SURFACE_LABEL } from './surface.ts'
export { cleanAttachmentId, sanitizeId } from './thread-id.ts'
