// Telegram, for the program that puts the pieces together: the dashboard's Telegram section (settings, access, test) and the
// sleep watch that wakes an asleep agent. Everything else is in ./index.ts.

export { realTelegramSleepWatch } from './sleep-service.ts'
export { changeTelegramAccess, readTelegramState, setTelegramEnabled, TelegramError, testTelegram, useBuiltInTelegram } from './settings.ts'
