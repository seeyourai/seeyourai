#!/usr/bin/env node
// Usage: node host/main.mjs <config.json>
// config.channel picks the connector: "googlechat" (default) or "telegram".
// Google Chat: the service-account key comes from GOOGLE_CHAT_SERVICE_ACCOUNT (the JSON) or
// GOOGLE_CHAT_SERVICE_ACCOUNT_FILE (a path to it). Telegram: the bot token comes from
// TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_TOKEN_FILE (a path, mode 600). Runs until SIGINT or SIGTERM.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { isolateOpenClaw } from './isolate.mjs'

const file = process.argv[2]
if (!file) {
  process.stderr.write('usage: node host/main.mjs <config.json>\n')
  process.exit(2)
}
const path = resolve(file)
const config = JSON.parse(readFileSync(path, 'utf8'))
// Point OpenClaw's SDK at our own state folder (and turn off its telemetry) before any of
// it loads. createHost does this again; doing it here covers every import that follows.
if (!config.stateDir) {
  process.stderr.write('config.stateDir is required\n')
  process.exit(2)
}
isolateOpenClaw(resolve(dirname(path), config.stateDir))
const telegram = config.channel === 'telegram'
const host = telegram
  ? await (await import('./telegram/host.mjs')).createTelegramHost({ config, baseDir: dirname(path) })
  : await (await import('./host.mjs')).createHost({ config, baseDir: dirname(path) })
await host.start()
process.stderr.write(telegram ? 'connectors: telegram running; long-polling getUpdates\n' : `connectors: googlechat running; pulling ${config.pubsub.subscription}\n`)
const shutdown = () => {
  host.stop().then(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
await host.run()
