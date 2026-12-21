// Telegram: the agent's own Telegram bot (server:telegram, the process in channels/telegram), as the rest of the program sees it:
// the chat log it keeps, the pictures and files in it, typed delivery when channels are off, the bot's name from its token, and
// whether the stock plugin has moved on.
//
//   readTelegramLog(stateDir)                      the messages in and out, as feed items
//   await sendToTelegramChat(env, chat, text)      typed delivery: say it to the chat directly
//   await telegramGetMe(token)                     is the token good, and whose is it
//
// This file is all that other code may use, and ./app.ts for the program that puts the pieces together (the dashboard's Telegram
// section, the sleep watch the daemon runs). The server (channels/telegram) is another process; it reads ./log.ts directly to stay small.

export { type FetchLike, telegramGetMe } from './bot-api.ts'
export { logTelegramLine, readTelegramLog, type TelegramLogLine, telegramLogPath } from './log.ts'
export { attachTelegramMedia } from './media.ts'
export { noteTelegramTold, sendToTelegramChat, telegramChatOf, telegramOut, telegramThread, telegramTold, toldKey } from './typed.ts'
export { parseTelegramBase, type TelegramBase, telegramUpstreamNote } from './upstream-check.ts'
