# Vendored: OpenClaw's Telegram plugin

- **Upstream:** https://github.com/openclaw/openclaw, tag `v2026.12.12`, folder `extensions/telegram`.
- **Licence:** MIT, copyright the OpenClaw Foundation. See [LICENSE](LICENSE), copied unchanged.
- **Files:** 264 TypeScript files, 52636 lines. Copied byte for byte; nothing is edited.
- **Made by:** `node scripts/vendor-telegram.mjs --source <checkout> --write`. Do not edit these files:
  re-vendor instead, and put any change in the host (`host/telegram`, `host/shims`).

## Why these files

They are the runtime import closure of the five entry points the host uses (type-only imports left out):

- `channel-plugin-api.ts`: the plugin object: config, outbound sendText (formatting, chunking, Bot API send).
- `runtime-setter-api.ts`: setTelegramRuntime: hands the plugin our runtime.
- `src/bot.ts`: createTelegramBot: the grammy bot and its update handlers.
- `src/bot-processing-outcome.ts`: runWithTelegramUpdateProcessingFrame: tells the host an update is finished.
- `src/telegram-ingress-worker.runtime.ts`: runTelegramIngressWorkerRuntime: the getUpdates long poll, run in-process.

`src/channel.ts` (reached from `channel-plugin-api.ts`) imports most of the plugin statically:
accounts and config, security and doctor checks, outbound send and formatting, threading, approvals and
setup. So the closure is most of the plugin. Some files are only imported lazily, on paths the host never
takes (OpenClaw's polling session and webhook, the SQLite ingress spool, native commands, sticker vision);
they are kept so that the import graph stays whole.

The plugin's other imports are public: 141 `openclaw/plugin-sdk/*` modules from the pinned npm
`openclaw`, and the npm packages `@grammyjs/transformer-throttler`, `abort-controller`, `grammy`, `typebox`, `undici`, `zod` (pinned in `package.json`
to the versions in the plugin's own `package.json`).

## Files

| Vendored | Upstream path | sha256 (12) |
| --- | --- | --- |
| `channel-plugin-api.ts` | `extensions/telegram/channel-plugin-api.ts` | 158c4b71c8a0 |
| `runtime-setter-api.ts` | `extensions/telegram/runtime-setter-api.ts` | 3ec608ec43e4 |
| `src/access-groups.ts` | `extensions/telegram/src/access-groups.ts` | 4dc8f8db630b |
| `src/account-config.ts` | `extensions/telegram/src/account-config.ts` | 7374f66ee544 |
| `src/account-inspect.ts` | `extensions/telegram/src/account-inspect.ts` | 28d9b39d5100 |
| `src/account-owner.ts` | `extensions/telegram/src/account-owner.ts` | 211483a4057c |
| `src/account-selection.ts` | `extensions/telegram/src/account-selection.ts` | 97efaf82d33f |
| `src/account-throttler-lifecycle.ts` | `extensions/telegram/src/account-throttler-lifecycle.ts` | a9a5f7a91225 |
| `src/account-throttler.ts` | `extensions/telegram/src/account-throttler.ts` | 51a8d02c1d8e |
| `src/accounts.ts` | `extensions/telegram/src/accounts.ts` | eb317b6e83c3 |
| `src/action-names.ts` | `extensions/telegram/src/action-names.ts` | 86dd27b505d0 |
| `src/action-params.ts` | `extensions/telegram/src/action-params.ts` | 11583f8f1b5f |
| `src/action-runtime.ts` | `extensions/telegram/src/action-runtime.ts` | 866e7e3b7d3f |
| `src/action-threading.ts` | `extensions/telegram/src/action-threading.ts` | 82b57228793e |
| `src/agent-prompt.ts` | `extensions/telegram/src/agent-prompt.ts` | 211c114eab75 |
| `src/allow-from.ts` | `extensions/telegram/src/allow-from.ts` | 8c078abb72f4 |
| `src/allowed-updates.ts` | `extensions/telegram/src/allowed-updates.ts` | fefa085b961b |
| `src/api-fetch.ts` | `extensions/telegram/src/api-fetch.ts` | 62de785045f0 |
| `src/api-logging.ts` | `extensions/telegram/src/api-logging.ts` | 029fa52271e2 |
| `src/api-root.ts` | `extensions/telegram/src/api-root.ts` | a1479e236023 |
| `src/approval-callback-data.ts` | `extensions/telegram/src/approval-callback-data.ts` | 82256a05727f |
| `src/approval-handler.runtime.ts` | `extensions/telegram/src/approval-handler.runtime.ts` | bfb38dcd63fc |
| `src/approval-native.ts` | `extensions/telegram/src/approval-native.ts` | ac0e154b2fd2 |
| `src/approval-terminal.ts` | `extensions/telegram/src/approval-terminal.ts` | 0bd65ddc5d6b |
| `src/audit-membership-runtime.ts` | `extensions/telegram/src/audit-membership-runtime.ts` | e760403df8b8 |
| `src/audit.ts` | `extensions/telegram/src/audit.ts` | d50592536144 |
| `src/auto-topic-label-config.ts` | `extensions/telegram/src/auto-topic-label-config.ts` | 1de8188d0000 |
| `src/bot-access.ts` | `extensions/telegram/src/bot-access.ts` | b8a9c818eb72 |
| `src/bot-core.ts` | `extensions/telegram/src/bot-core.ts` | 7ba1adbb12db |
| `src/bot-handlers.callback-actions.ts` | `extensions/telegram/src/bot-handlers.callback-actions.ts` | 9ecf4ff04a6b |
| `src/bot-handlers.callback-router-controls.ts` | `extensions/telegram/src/bot-handlers.callback-router-controls.ts` | a34df52777e7 |
| `src/bot-handlers.callback-router.ts` | `extensions/telegram/src/bot-handlers.callback-router.ts` | 1226ad4f54e0 |
| `src/bot-handlers.debounce-key.ts` | `extensions/telegram/src/bot-handlers.debounce-key.ts` | 728d1f2117aa |
| `src/bot-handlers.event-bindings.ts` | `extensions/telegram/src/bot-handlers.event-bindings.ts` | 6dde67cca186 |
| `src/bot-handlers.inbound-authorization.ts` | `extensions/telegram/src/bot-handlers.inbound-authorization.ts` | d2f64a2c5b69 |
| `src/bot-handlers.inbound-buffer.ts` | `extensions/telegram/src/bot-handlers.inbound-buffer.ts` | 2d3c05094ccf |
| `src/bot-handlers.inbound-media.ts` | `extensions/telegram/src/bot-handlers.inbound-media.ts` | 83add8e2fdc2 |
| `src/bot-handlers.inbound-pipeline.ts` | `extensions/telegram/src/bot-handlers.inbound-pipeline.ts` | 85cccbd58013 |
| `src/bot-handlers.media.ts` | `extensions/telegram/src/bot-handlers.media.ts` | ae5adf7d5b8c |
| `src/bot-handlers.message-context.ts` | `extensions/telegram/src/bot-handlers.message-context.ts` | d2186fd6eea1 |
| `src/bot-handlers.message-pipeline.ts` | `extensions/telegram/src/bot-handlers.message-pipeline.ts` | 5203d70a2787 |
| `src/bot-handlers.runtime.ts` | `extensions/telegram/src/bot-handlers.runtime.ts` | d40500fd8eea |
| `src/bot-info-cache.ts` | `extensions/telegram/src/bot-info-cache.ts` | c21b9a3c05d6 |
| `src/bot-info.ts` | `extensions/telegram/src/bot-info.ts` | 4a9b5ba90f64 |
| `src/bot-loop-protection.ts` | `extensions/telegram/src/bot-loop-protection.ts` | 40e1b32984b5 |
| `src/bot-message-avatar.ts` | `extensions/telegram/src/bot-message-avatar.ts` | 9cd538b73cf5 |
| `src/bot-message-context.body.ts` | `extensions/telegram/src/bot-message-context.body.ts` | ddf697aef35c |
| `src/bot-message-context.runtime.ts` | `extensions/telegram/src/bot-message-context.runtime.ts` | 80d9df5a5a8b |
| `src/bot-message-context.session.runtime.ts` | `extensions/telegram/src/bot-message-context.session.runtime.ts` | 9c37fe085c44 |
| `src/bot-message-context.session.ts` | `extensions/telegram/src/bot-message-context.session.ts` | c86769d3056c |
| `src/bot-message-context.ts` | `extensions/telegram/src/bot-message-context.ts` | b62f6e67d3fa |
| `src/bot-message-dispatch-context.ts` | `extensions/telegram/src/bot-message-dispatch-context.ts` | 5a649986e67a |
| `src/bot-message-dispatch-delivery.ts` | `extensions/telegram/src/bot-message-dispatch-delivery.ts` | 21f5ecf04673 |
| `src/bot-message-dispatch-draft.ts` | `extensions/telegram/src/bot-message-dispatch-draft.ts` | c695a8622e29 |
| `src/bot-message-dispatch-payload.ts` | `extensions/telegram/src/bot-message-dispatch-payload.ts` | c0b0f9075dda |
| `src/bot-message-dispatch-progress.ts` | `extensions/telegram/src/bot-message-dispatch-progress.ts` | 6168f15b6cab |
| `src/bot-message-dispatch-reply.ts` | `extensions/telegram/src/bot-message-dispatch-reply.ts` | 80eb6f666755 |
| `src/bot-message-dispatch-session.ts` | `extensions/telegram/src/bot-message-dispatch-session.ts` | 77960f590825 |
| `src/bot-message-dispatch-turn.ts` | `extensions/telegram/src/bot-message-dispatch-turn.ts` | 4a05e58c5ab8 |
| `src/bot-message-dispatch.media-dedup.ts` | `extensions/telegram/src/bot-message-dispatch.media-dedup.ts` | c72cffa4e762 |
| `src/bot-message-dispatch.ts` | `extensions/telegram/src/bot-message-dispatch.ts` | 95190f5c3113 |
| `src/bot-message.ts` | `extensions/telegram/src/bot-message.ts` | 2eecfd978fcd |
| `src/bot-native-command-builtins.ts` | `extensions/telegram/src/bot-native-command-builtins.ts` | 1801dbac2993 |
| `src/bot-native-command-dispatch.ts` | `extensions/telegram/src/bot-native-command-dispatch.ts` | a5bb85f0b191 |
| `src/bot-native-command-login.ts` | `extensions/telegram/src/bot-native-command-login.ts` | ef413e9e0b15 |
| `src/bot-native-command-menu-state.ts` | `extensions/telegram/src/bot-native-command-menu-state.ts` | 3c66ba21607f |
| `src/bot-native-command-menu.ts` | `extensions/telegram/src/bot-native-command-menu.ts` | 4e4eb3d8d819 |
| `src/bot-native-command-plugins.ts` | `extensions/telegram/src/bot-native-command-plugins.ts` | d1fb0a052255 |
| `src/bot-native-commands.runtime.ts` | `extensions/telegram/src/bot-native-commands.runtime.ts` | a05ba836c2ca |
| `src/bot-native-commands.ts` | `extensions/telegram/src/bot-native-commands.ts` | cd2b2650856c |
| `src/bot-processing-outcome.ts` | `extensions/telegram/src/bot-processing-outcome.ts` | 7a04e39c89be |
| `src/bot-update-tracker.ts` | `extensions/telegram/src/bot-update-tracker.ts` | 493cb730a5fe |
| `src/bot-updates.ts` | `extensions/telegram/src/bot-updates.ts` | b7bd120859e8 |
| `src/bot.runtime.ts` | `extensions/telegram/src/bot.runtime.ts` | 7e006317a37a |
| `src/bot.ts` | `extensions/telegram/src/bot.ts` | 71925f485bc9 |
| `src/bot/body-helpers.ts` | `extensions/telegram/src/bot/body-helpers.ts` | 8edd4ad85b3a |
| `src/bot/delivery.hooks.ts` | `extensions/telegram/src/bot/delivery.hooks.ts` | 7cb0faee2d97 |
| `src/bot/delivery.pin.ts` | `extensions/telegram/src/bot/delivery.pin.ts` | 231a1b871d89 |
| `src/bot/delivery.replies.ts` | `extensions/telegram/src/bot/delivery.replies.ts` | 003b04c99d0a |
| `src/bot/delivery.resolve-media.ts` | `extensions/telegram/src/bot/delivery.resolve-media.ts` | c74fbf85e4dd |
| `src/bot/delivery.ts` | `extensions/telegram/src/bot/delivery.ts` | a9bf1976584e |
| `src/bot/helpers.ts` | `extensions/telegram/src/bot/helpers.ts` | 74ce8e71b6e9 |
| `src/bot/inbound-text-entities.ts` | `extensions/telegram/src/bot/inbound-text-entities.ts` | 04f3db9d740c |
| `src/bot/native-quote.ts` | `extensions/telegram/src/bot/native-quote.ts` | aa8d5dd6ff96 |
| `src/button-types.ts` | `extensions/telegram/src/button-types.ts` | 5237881f1b23 |
| `src/callback-query-answer-state.ts` | `extensions/telegram/src/callback-query-answer-state.ts` | 84ab345dbaf9 |
| `src/caption.ts` | `extensions/telegram/src/caption.ts` | c53d54247504 |
| `src/channel-actions.ts` | `extensions/telegram/src/channel-actions.ts` | 712c037b9940 |
| `src/channel.setup.ts` | `extensions/telegram/src/channel.setup.ts` | e6191450315f |
| `src/channel.ts` | `extensions/telegram/src/channel.ts` | 122d2b4886fc |
| `src/chat-action-timing.ts` | `extensions/telegram/src/chat-action-timing.ts` | fc1b852cb8d1 |
| `src/chunk-delivery.ts` | `extensions/telegram/src/chunk-delivery.ts` | 83982950cef0 |
| `src/client-fetch.ts` | `extensions/telegram/src/client-fetch.ts` | 7556c51d4099 |
| `src/command-config.ts` | `extensions/telegram/src/command-config.ts` | 5c13809fffd2 |
| `src/command-ui.ts` | `extensions/telegram/src/command-ui.ts` | e4b6e36d1120 |
| `src/config-adapter.ts` | `extensions/telegram/src/config-adapter.ts` | 15e8a73a01c9 |
| `src/config-schema.ts` | `extensions/telegram/src/config-schema.ts` | 736e820b2721 |
| `src/config-ui-hints.ts` | `extensions/telegram/src/config-ui-hints.ts` | 3c21fe7720f7 |
| `src/control-ui-base-path.ts` | `extensions/telegram/src/control-ui-base-path.ts` | 2f5cfd79f3d9 |
| `src/conversation-fork.ts` | `extensions/telegram/src/conversation-fork.ts` | ca0bc418285f |
| `src/conversation-route-owner.ts` | `extensions/telegram/src/conversation-route-owner.ts` | db543c9b7216 |
| `src/conversation-route.ts` | `extensions/telegram/src/conversation-route.ts` | b76e305d3ed9 |
| `src/directory-config.ts` | `extensions/telegram/src/directory-config.ts` | c1f02ed4be49 |
| `src/dispatcher-pool-options.ts` | `extensions/telegram/src/dispatcher-pool-options.ts` | 95a16cddd177 |
| `src/dm-access.ts` | `extensions/telegram/src/dm-access.ts` | 1febcb8b47db |
| `src/dm-history.ts` | `extensions/telegram/src/dm-history.ts` | 70948936f8b2 |
| `src/dm-session-key.ts` | `extensions/telegram/src/dm-session-key.ts` | a9eca3423782 |
| `src/dm-topic-adopt.ts` | `extensions/telegram/src/dm-topic-adopt.ts` | 6b97d8947529 |
| `src/doctor-contract.ts` | `extensions/telegram/src/doctor-contract.ts` | baec4f59b3fb |
| `src/doctor.ts` | `extensions/telegram/src/doctor.ts` | 7c9d8dc435ff |
| `src/draft-stream-message.ts` | `extensions/telegram/src/draft-stream-message.ts` | 41bc9fdfe37f |
| `src/draft-stream.ts` | `extensions/telegram/src/draft-stream.ts` | 8966b5bb5121 |
| `src/error-policy.ts` | `extensions/telegram/src/error-policy.ts` | 99ee1da9ba41 |
| `src/exec-approval-forwarding.ts` | `extensions/telegram/src/exec-approval-forwarding.ts` | 821db89a14c7 |
| `src/exec-approvals.ts` | `extensions/telegram/src/exec-approvals.ts` | efc724127949 |
| `src/fetch-transport.ts` | `extensions/telegram/src/fetch-transport.ts` | 0bbada817e34 |
| `src/fetch.ts` | `extensions/telegram/src/fetch.ts` | d513dc1af846 |
| `src/final-delivery-config.ts` | `extensions/telegram/src/final-delivery-config.ts` | fbc440b22013 |
| `src/format-assistant-transcript.ts` | `extensions/telegram/src/format-assistant-transcript.ts` | d12973e9b87d |
| `src/format-html-text.ts` | `extensions/telegram/src/format-html-text.ts` | d85347fa369b |
| `src/format-html.ts` | `extensions/telegram/src/format-html.ts` | f3e747a92b66 |
| `src/format.ts` | `extensions/telegram/src/format.ts` | aa5884240948 |
| `src/forum-service-message.ts` | `extensions/telegram/src/forum-service-message.ts` | 4d6389766a0b |
| `src/forum-topic-metadata.ts` | `extensions/telegram/src/forum-topic-metadata.ts` | 20a3ef988446 |
| `src/grammy-api-throttler.ts` | `extensions/telegram/src/grammy-api-throttler.ts` | ce8876261534 |
| `src/group-access.ts` | `extensions/telegram/src/group-access.ts` | c6f2e16f8337 |
| `src/group-config-helpers.ts` | `extensions/telegram/src/group-config-helpers.ts` | b82c69a6fd3f |
| `src/group-history-window.ts` | `extensions/telegram/src/group-history-window.ts` | c9b221bca737 |
| `src/group-migration.ts` | `extensions/telegram/src/group-migration.ts` | 62c58c841366 |
| `src/group-policy.ts` | `extensions/telegram/src/group-policy.ts` | e7998ecf9c4f |
| `src/history-policy.ts` | `extensions/telegram/src/history-policy.ts` | d7de76b5eaa9 |
| `src/history-read.ts` | `extensions/telegram/src/history-read.ts` | 1cda992c071b |
| `src/inbound-event-delivery.ts` | `extensions/telegram/src/inbound-event-delivery.ts` | 545563d8c8ba |
| `src/ingress.ts` | `extensions/telegram/src/ingress.ts` | de94dcdcf2ba |
| `src/inline-buttons.ts` | `extensions/telegram/src/inline-buttons.ts` | 0decbda384cb |
| `src/inline-keyboard.ts` | `extensions/telegram/src/inline-keyboard.ts` | f4db387c30d2 |
| `src/interactive-dispatch.ts` | `extensions/telegram/src/interactive-dispatch.ts` | f9168cbb4908 |
| `src/interactive-fallback.ts` | `extensions/telegram/src/interactive-fallback.ts` | 8d587d936e0f |
| `src/lane-delivery-state.ts` | `extensions/telegram/src/lane-delivery-state.ts` | d0e6f13eb300 |
| `src/lane-delivery-text-deliverer.ts` | `extensions/telegram/src/lane-delivery-text-deliverer.ts` | 37efe7594f45 |
| `src/location-message-hook.ts` | `extensions/telegram/src/location-message-hook.ts` | bb72f365b7c2 |
| `src/message-cache-codec.ts` | `extensions/telegram/src/message-cache-codec.ts` | 698f31966c12 |
| `src/message-cache-persistence.ts` | `extensions/telegram/src/message-cache-persistence.ts` | 4ebd0096171a |
| `src/message-cache.ts` | `extensions/telegram/src/message-cache.ts` | e2ae17611193 |
| `src/message-dispatch-dedupe.ts` | `extensions/telegram/src/message-dispatch-dedupe.ts` | e9fe98eee87d |
| `src/message-topic-binding.ts` | `extensions/telegram/src/message-topic-binding.ts` | 7120194c7b2c |
| `src/model-buttons.ts` | `extensions/telegram/src/model-buttons.ts` | 4fba4e4abc60 |
| `src/monitor.ts` | `extensions/telegram/src/monitor.ts` | 483438aaf4ab |
| `src/native-button-params.ts` | `extensions/telegram/src/native-button-params.ts` | 0f02697a42a6 |
| `src/native-command-callback-data.ts` | `extensions/telegram/src/native-command-callback-data.ts` | cc4be332c5bc |
| `src/network-config.ts` | `extensions/telegram/src/network-config.ts` | 507230a2d6f4 |
| `src/network-errors.ts` | `extensions/telegram/src/network-errors.ts` | 2bf8b684fbfa |
| `src/normalize.ts` | `extensions/telegram/src/normalize.ts` | a354dcf306b9 |
| `src/outbound-adapter.ts` | `extensions/telegram/src/outbound-adapter.ts` | a4b538492067 |
| `src/outbound-media-batches.ts` | `extensions/telegram/src/outbound-media-batches.ts` | 5d4b146084d6 |
| `src/outbound-media.ts` | `extensions/telegram/src/outbound-media.ts` | ba5db8b90260 |
| `src/outbound-message-context.ts` | `extensions/telegram/src/outbound-message-context.ts` | d0813685c553 |
| `src/outbound-params.ts` | `extensions/telegram/src/outbound-params.ts` | 6b53f5398871 |
| `src/poll-answer-context.ts` | `extensions/telegram/src/poll-answer-context.ts` | b4a05b5b61af |
| `src/poll-registry.ts` | `extensions/telegram/src/poll-registry.ts` | c3fef92af744 |
| `src/poll-visibility.ts` | `extensions/telegram/src/poll-visibility.ts` | 6c0a49a0b820 |
| `src/polling-lease.ts` | `extensions/telegram/src/polling-lease.ts` | afecbfbfe654 |
| `src/polling-liveness.ts` | `extensions/telegram/src/polling-liveness.ts` | 102ebc78a68e |
| `src/polling-session-restart-policy.ts` | `extensions/telegram/src/polling-session-restart-policy.ts` | 5f7b0c09de21 |
| `src/polling-session.ts` | `extensions/telegram/src/polling-session.ts` | 6c89e73fbab7 |
| `src/polling-transport-state.ts` | `extensions/telegram/src/polling-transport-state.ts` | 1ad3c0b6fbce |
| `src/preview-streaming.ts` | `extensions/telegram/src/preview-streaming.ts` | 0268089f5657 |
| `src/probe.ts` | `extensions/telegram/src/probe.ts` | 8ce857eec075 |
| `src/progress-draft-preview.ts` | `extensions/telegram/src/progress-draft-preview.ts` | 8203ef95e36f |
| `src/prompt-context-projection.ts` | `extensions/telegram/src/prompt-context-projection.ts` | a42d9b9ec147 |
| `src/prompt-media-path.ts` | `extensions/telegram/src/prompt-media-path.ts` | 396dae5b7167 |
| `src/provider-thread-proof.ts` | `extensions/telegram/src/provider-thread-proof.ts` | 31e79d7bcf8a |
| `src/question-callback-data.ts` | `extensions/telegram/src/question-callback-data.ts` | d01f7f6a81b2 |
| `src/question-finalization.ts` | `extensions/telegram/src/question-finalization.ts` | e2df99253216 |
| `src/reaction-level.ts` | `extensions/telegram/src/reaction-level.ts` | e6ee7d1caa86 |
| `src/reasoning-lane-coordinator.ts` | `extensions/telegram/src/reasoning-lane-coordinator.ts` | 147f6984c528 |
| `src/reply-parameters.ts` | `extensions/telegram/src/reply-parameters.ts` | 3ce4c4d6e198 |
| `src/request-authority.ts` | `extensions/telegram/src/request-authority.ts` | fad9ae33f97c |
| `src/request-timeouts.ts` | `extensions/telegram/src/request-timeouts.ts` | cdc3293ad497 |
| `src/rich-block-model.ts` | `extensions/telegram/src/rich-block-model.ts` | f423f0ba198c |
| `src/rich-block-split.ts` | `extensions/telegram/src/rich-block-split.ts` | 326ed318b306 |
| `src/rich-blocks-html-map.ts` | `extensions/telegram/src/rich-blocks-html-map.ts` | be49154fb2db |
| `src/rich-blocks-html.ts` | `extensions/telegram/src/rich-blocks-html.ts` | 2b1d4d0ab83f |
| `src/rich-blocks.ts` | `extensions/telegram/src/rich-blocks.ts` | 3267d8ebc69a |
| `src/rich-message.ts` | `extensions/telegram/src/rich-message.ts` | 461647867d2c |
| `src/rich-messages-config.ts` | `extensions/telegram/src/rich-messages-config.ts` | 4353dc2749a8 |
| `src/rich-plain-fallback.ts` | `extensions/telegram/src/rich-plain-fallback.ts` | ba0c70fa93e8 |
| `src/runtime.ts` | `extensions/telegram/src/runtime.ts` | bfb4a4dcd2f2 |
| `src/secret-contract.ts` | `extensions/telegram/src/secret-contract.ts` | 0492367e1e6a |
| `src/security-audit.ts` | `extensions/telegram/src/security-audit.ts` | d1083035b021 |
| `src/security.ts` | `extensions/telegram/src/security.ts` | e5ca4cafd4e3 |
| `src/send-actions.ts` | `extensions/telegram/src/send-actions.ts` | 1d5b44ac8b5c |
| `src/send-context.ts` | `extensions/telegram/src/send-context.ts` | 4c001c5b4c11 |
| `src/send-edit.ts` | `extensions/telegram/src/send-edit.ts` | 8761948cc077 |
| `src/send-error-predicates.ts` | `extensions/telegram/src/send-error-predicates.ts` | c3a6004b27b2 |
| `src/send-forum-topics.ts` | `extensions/telegram/src/send-forum-topics.ts` | 3825ad3ec999 |
| `src/send-location.ts` | `extensions/telegram/src/send-location.ts` | 546487a95b69 |
| `src/send-message-text.ts` | `extensions/telegram/src/send-message-text.ts` | 8550aab1985b |
| `src/send-message.ts` | `extensions/telegram/src/send-message.ts` | 3c44bf0417a8 |
| `src/send-outbound.ts` | `extensions/telegram/src/send-outbound.ts` | 5eb4d5f36c1e |
| `src/send-prepared.ts` | `extensions/telegram/src/send-prepared.ts` | 3c698181f3a0 |
| `src/send-runtime.ts` | `extensions/telegram/src/send-runtime.ts` | 5cb0c18631eb |
| `src/send-special.ts` | `extensions/telegram/src/send-special.ts` | 2a0509907ff5 |
| `src/send.ts` | `extensions/telegram/src/send.ts` | 87b6f1bc9bfd |
| `src/sendchataction-401-backoff.ts` | `extensions/telegram/src/sendchataction-401-backoff.ts` | 47c6d13770a3 |
| `src/sent-message-cache.ts` | `extensions/telegram/src/sent-message-cache.ts` | a081b69f08e7 |
| `src/sequential-key.ts` | `extensions/telegram/src/sequential-key.ts` | a2548de6d9f7 |
| `src/sequentialize.ts` | `extensions/telegram/src/sequentialize.ts` | ccc012631203 |
| `src/session-conversation.ts` | `extensions/telegram/src/session-conversation.ts` | cc5fde998e55 |
| `src/setup-contract.ts` | `extensions/telegram/src/setup-contract.ts` | eff3d7578e13 |
| `src/setup-core.ts` | `extensions/telegram/src/setup-core.ts` | 567c326287c2 |
| `src/setup-plugin.ts` | `extensions/telegram/src/setup-plugin.ts` | cb53ab3c48b4 |
| `src/setup-surface.helpers.ts` | `extensions/telegram/src/setup-surface.helpers.ts` | 9f544fe146ae |
| `src/setup-surface.ts` | `extensions/telegram/src/setup-surface.ts` | ec562d6f8e56 |
| `src/startup-probe-limiter.ts` | `extensions/telegram/src/startup-probe-limiter.ts` | 4c604a3d1cf3 |
| `src/state-account-id.ts` | `extensions/telegram/src/state-account-id.ts` | ccd5dd8c0af2 |
| `src/status-issues.ts` | `extensions/telegram/src/status-issues.ts` | 640f81d509f1 |
| `src/status-reaction-variants.ts` | `extensions/telegram/src/status-reaction-variants.ts` | a0d2583162be |
| `src/sticker-cache-store.ts` | `extensions/telegram/src/sticker-cache-store.ts` | 21aedb635b33 |
| `src/sticker-cache.ts` | `extensions/telegram/src/sticker-cache.ts` | 415a05f0ca46 |
| `src/sticker-vision.runtime.ts` | `extensions/telegram/src/sticker-vision.runtime.ts` | 55e6a62bf3ef |
| `src/sticker-vision.ts` | `extensions/telegram/src/sticker-vision.ts` | 2d7e7668ee96 |
| `src/target-writeback.ts` | `extensions/telegram/src/target-writeback.ts` | d0bd2125fc72 |
| `src/targets.ts` | `extensions/telegram/src/targets.ts` | 20b5c8e94f70 |
| `src/telegram-ingress-drain-factory.ts` | `extensions/telegram/src/telegram-ingress-drain-factory.ts` | 45c98a52a119 |
| `src/telegram-ingress-drain.ts` | `extensions/telegram/src/telegram-ingress-drain.ts` | e88d9f1b0f80 |
| `src/telegram-ingress-legacy-control.ts` | `extensions/telegram/src/telegram-ingress-legacy-control.ts` | 8fa7aa308a2d |
| `src/telegram-ingress-non-retryable.ts` | `extensions/telegram/src/telegram-ingress-non-retryable.ts` | 2480f5ae83bd |
| `src/telegram-ingress-spool.payload.ts` | `extensions/telegram/src/telegram-ingress-spool.payload.ts` | a9370e275fec |
| `src/telegram-ingress-spool.ts` | `extensions/telegram/src/telegram-ingress-spool.ts` | 31ebbdf7dcc0 |
| `src/telegram-ingress-supersede-auth.ts` | `extensions/telegram/src/telegram-ingress-supersede-auth.ts` | e5a63339c376 |
| `src/telegram-ingress-supersede.ts` | `extensions/telegram/src/telegram-ingress-supersede.ts` | cce7d37164e4 |
| `src/telegram-ingress-worker.protocol.ts` | `extensions/telegram/src/telegram-ingress-worker.protocol.ts` | e41eba5b848b |
| `src/telegram-ingress-worker.runtime.ts` | `extensions/telegram/src/telegram-ingress-worker.runtime.ts` | 3d2e497c8fb7 |
| `src/telegram-ingress-worker.ts` | `extensions/telegram/src/telegram-ingress-worker.ts` | 9e2029d6cdb0 |
| `src/telegram-text-delivery.ts` | `extensions/telegram/src/telegram-text-delivery.ts` | a8ed1d850bfa |
| `src/text-chunk-limit.ts` | `extensions/telegram/src/text-chunk-limit.ts` | 9178b49b99b5 |
| `src/text-width.ts` | `extensions/telegram/src/text-width.ts` | 7a129d7d3da2 |
| `src/thread-bindings-channel.ts` | `extensions/telegram/src/thread-bindings-channel.ts` | fab3988ee7d2 |
| `src/thread-bindings-persistence.ts` | `extensions/telegram/src/thread-bindings-persistence.ts` | 04eafab20d78 |
| `src/thread-bindings-reconcile.ts` | `extensions/telegram/src/thread-bindings-reconcile.ts` | e3240a3abf03 |
| `src/thread-bindings-session.ts` | `extensions/telegram/src/thread-bindings-session.ts` | 83056a9daaed |
| `src/thread-bindings-state.ts` | `extensions/telegram/src/thread-bindings-state.ts` | 9353bcae7b2a |
| `src/thread-bindings-store.ts` | `extensions/telegram/src/thread-bindings-store.ts` | f62cd5fd9db0 |
| `src/thread-bindings.ts` | `extensions/telegram/src/thread-bindings.ts` | a5a2ecd481ee |
| `src/thread-spec.ts` | `extensions/telegram/src/thread-spec.ts` | 5b7b6ea00302 |
| `src/threading-tool-context.ts` | `extensions/telegram/src/threading-tool-context.ts` | 0c06da348036 |
| `src/token-fingerprint.ts` | `extensions/telegram/src/token-fingerprint.ts` | 48a68e4b6563 |
| `src/token.ts` | `extensions/telegram/src/token.ts` | 55ef15654168 |
| `src/topic-conversation.ts` | `extensions/telegram/src/topic-conversation.ts` | accf542f1b7e |
| `src/topic-name-cache.ts` | `extensions/telegram/src/topic-name-cache.ts` | cbea3ca8d6fc |
| `src/transport-status.ts` | `extensions/telegram/src/transport-status.ts` | 5e0d45ecac71 |
| `src/update-offset-persistence.ts` | `extensions/telegram/src/update-offset-persistence.ts` | 2f7d619642c9 |
| `src/update-offset-store.ts` | `extensions/telegram/src/update-offset-store.ts` | bbdf6b17eac9 |
| `src/voice.ts` | `extensions/telegram/src/voice.ts` | c47cc5e1aebf |
| `src/webhook-legacy.ts` | `extensions/telegram/src/webhook-legacy.ts` | 8a4205d7333e |
| `src/webhook-route.ts` | `extensions/telegram/src/webhook-route.ts` | d919e201d179 |
| `src/webhook.ts` | `extensions/telegram/src/webhook.ts` | a2b43e799fa7 |
| `src/widgets/widget-bot-api.ts` | `extensions/telegram/src/widgets/widget-bot-api.ts` | 7c1540b768ec |
| `src/widgets/widget-guidance.ts` | `extensions/telegram/src/widgets/widget-guidance.ts` | 17e3e95c4640 |
| `src/widgets/widget-query-context.ts` | `extensions/telegram/src/widgets/widget-query-context.ts` | b113a33a9d0d |
| `src/widgets/widget-query-router.ts` | `extensions/telegram/src/widgets/widget-query-router.ts` | 7af758ce56fe |
| `src/widgets/widget-store.ts` | `extensions/telegram/src/widgets/widget-store.ts` | c9cd3d74e0a0 |
| `update-offset-runtime-api.ts` | `extensions/telegram/update-offset-runtime-api.ts` | a49bf64e199d |
