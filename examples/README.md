# Examples

- [`bots/samplebot`](bots/samplebot): a complete example bot (mission, memory, a schedule). Copy it to start your own.
- [`bots/jokebot`](bots/jokebot), [`bots/weatherbot`](bots/weatherbot): small bots used by the demo kit.
- [`config`](config): files to copy and edit. [`bot.env.example`](config/bot.env.example) lists every bot setting, [`AGENTS.md.example`](config/AGENTS.md.example) is a starting point for a bot's instructions, and the two `gitattributes-*.example` files encrypt a bot's brain ([PRIVACY](../docs/PRIVACY.md)).
- [`provisioned-bot/CLAUDE.md`](provisioned-bot/CLAUDE.md): an example instructions template for bots an app creates through the [App API](../docs/app-talk-api.md).
- [`notify-telegram.sh`](notify-telegram.sh): send yourself a Telegram message from a schedule or script.

The demo kit that makes the screenshots and the film is in [`demo`](demo): a pretend fleet with made-up bots and scripted replies. The talk SDK, a separate package other apps install, is in [`../packages/talk-sdk`](../packages/talk-sdk).
