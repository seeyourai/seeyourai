// Swap a few modules for ours, for a plugin's own code only; and load the vendored
// Telegram plugin's TypeScript source.
//
// A channel plugin imports `openclaw/plugin-sdk/<name>`. For the names listed here,
// an import made from inside a plugin resolves to our shim instead; the shim re-exports
// the real module and replaces one function. Imports made by anything else (the shims
// themselves, the SDK, our host) are left alone.
//
// - Google Chat: the npm package @openclaw/googlechat (plain JavaScript).
// - Telegram: OpenClaw's TypeScript source, vendored unchanged in vendor/telegram. Node
//   loads it with its own TypeScript transform (module.stripTypeScriptTypes); the source
//   imports `./x.js` where the file is `./x.ts`, so those are resolved to the .ts file.
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'

const shim = name => new URL(`./shims/${name}`, import.meta.url).href

export const VENDOR_TELEGRAM = new URL('../vendor/telegram/', import.meta.url).href

/** Per plugin: which parents it covers, and what their imports resolve to instead. */
export const PLUGINS = {
  googlechat: {
    covers: url => /\/node_modules\/@openclaw\//.test(url),
    shims: {
      'openclaw/plugin-sdk/webhook-targets': shim('webhook-targets.mjs'),
      'openclaw/plugin-sdk/channel-ingress-runtime': shim('channel-ingress-runtime.mjs'),
      'openclaw/plugin-sdk/ssrf-runtime': shim('ssrf-runtime.mjs'),
    },
  },
  telegram: {
    covers: url => url.startsWith(VENDOR_TELEGRAM),
    shims: {
      // Telegram API calls go through the host's egress (the fake Bot API in tests).
      undici: shim('undici.mjs'),
      'undici/index.js': shim('undici.mjs'),
      'openclaw/plugin-sdk/ssrf-runtime': shim('ssrf-runtime.mjs'),
      // Media downloads: OpenClaw's own, except that tests send them to the fake Bot API.
      'openclaw/plugin-sdk/media-runtime': shim('media-runtime.mjs'),
      // No Gateway plugin registry: the catalogue of plugin slash commands is empty.
      'openclaw/plugin-sdk/plugin-command-runtime': shim('plugin-command-runtime.mjs'),
    },
  },
}

/** Back-compat for the upgrade contract: Google Chat's swapped SDK modules. */
export const SHIMMED = PLUGINS.googlechat.shims

let installed = false

export function installShims() {
  if (installed) return
  installed = true
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL
      if (parent) {
        for (const plugin of Object.values(PLUGINS)) {
          if (!plugin.covers(parent)) continue
          if (plugin.shims[specifier]) return { url: plugin.shims[specifier], shortCircuit: true }
        }
        if (parent.startsWith(VENDOR_TELEGRAM) && specifier.startsWith('.') && specifier.endsWith('.js')) {
          const ts = new URL(specifier.replace(/\.js$/, '.ts'), parent)
          if (existsSync(fileURLToPath(ts))) return { url: ts.href, format: 'module', shortCircuit: true }
        }
      }
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url.startsWith(VENDOR_TELEGRAM) && url.endsWith('.ts')) {
        const source = readFileSync(fileURLToPath(url), 'utf8')
        return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'transform', sourceUrl: url }), shortCircuit: true }
      }
      return nextLoad(url, context)
    },
  })
}
