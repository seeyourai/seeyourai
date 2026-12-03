// A bot's name, as the daemon and the app talk API take it: letters, digits, `_` and `-`, starting
// with a letter or digit, at most 64. The one rule, for the server and for the talk SDK (its
// client checks it before it builds a URL, and chat-markers.ts before it maps an attachment). Part of the SDK's
// sources: it ships in the package, so it imports nothing.

export const BOT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i
