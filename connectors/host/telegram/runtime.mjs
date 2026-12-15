// The runtime the host gives the vendored Telegram plugin, in place of OpenClaw's Gateway
// runtime. Only the calls the plugin makes on our path are here; each says what it does.
import { createPluginStateKeyedStore, createPluginStateKeyedStoreV2, createPluginStateSyncKeyedStore } from 'openclaw/plugin-sdk/plugin-state-store-runtime'

export function createTelegramRuntime({ stateDir, log, verbose = false, resolver, buildContext, extra = {} }) {
  const always = { assertCurrent: () => {} }
  return {
    logging: {
      shouldLogVerbose: () => verbose,
      getChildLogger: () => ({ info: verbose ? log : () => {}, warn: log, error: log, debug: () => {}, trace: () => {}, child: () => ({ info: () => {}, warn: log, error: log, debug: () => {} }) }),
    },
    // OpenClaw's own keyed stores (bot info, offsets, caches), in its SQLite state database.
    // isolate.mjs points that at the host's stateDir, never at ~/.openclaw.
    state: {
      resolveStateDir: () => stateDir,
      openKeyedStore: options => createPluginStateKeyedStore('telegram', options),
      openKeyedStoreV2: (options, authority) => createPluginStateKeyedStoreV2('telegram', options, authority ?? always),
      openSyncKeyedStore: options => createPluginStateSyncKeyedStore('telegram', options),
    },
    channel: {
      inbound: {
        // Who may message which agent: our rules (access.mjs), not OpenClaw's pairing.
        ingress: { createResolver: () => resolver },
        buildContext,
      },
    },
    ...extra,
  }
}
export { setRuntimeConfigSnapshot } from 'openclaw/plugin-sdk/runtime-config-snapshot'
