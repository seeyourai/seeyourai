// Shim for openclaw/plugin-sdk/plugin-command-runtime, seen only by the vendored Telegram plugin.
//
// OpenClaw's version reads the Gateway's plugin registry, which the host does not have.
// Our agents get plain text (slash commands are OpenClaw features), so the catalogue of
// plugin commands is empty. Everything else is OpenClaw's own code.
export * from 'openclaw/plugin-sdk/plugin-command-runtime'

export function createPluginCommandRuntime() {
  return Object.freeze({
    listNativeCandidates: () => Object.freeze([]),
    retainNativeCatalog: () => {},
  })
}
