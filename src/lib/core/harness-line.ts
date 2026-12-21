// The marker in front of a line the harness writes into a chat (not the agent). It is a STORED and
// MATCHED format: saved threads already hold lines that start with it, and the dashboard recognises a
// harness line by it (src/ui/chat-turns.ts). So it stays the product's old name whatever the brand
// pack says: a renamed marker would leave every old line looking like the agent's own words.

export const HARNESS_PREFIX = '[See Your AI] '
