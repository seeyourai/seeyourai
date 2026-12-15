// The runtime the host gives a channel plugin, in place of OpenClaw's Gateway runtime.
// Only the calls the plugin makes are here; each says what it does for us.
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { decideAccess } from './access.mjs'

export function createPluginRuntime({ rules, stateDir, onTurn, log, verbose = false }) {
  return {
    logging: { shouldLogVerbose: () => verbose },
    state: { resolveStateDir: () => stateDir },
    channel: {
      // Slash-style control commands are OpenClaw features; our agents get plain text.
      commands: {
        shouldComputeCommandAuthorized: () => false,
        shouldHandleTextCommands: () => false,
        isControlCommandMessage: () => false,
      },
      text: {
        hasControlCommand: () => false,
        resolveChunkMode: () => 'length',
        chunkMarkdownTextWithMode: text => [text],
      },
      inbound: {
        // Who may message which agent: our rules (access.mjs), not OpenClaw's pairing.
        ingress: {
          createResolver: () => ({ message: async params => decideAccess(rules, params) }),
        },
        // The plugin builds its context object; we keep it as is and read it in run().
        buildContext: params => params,
        // OpenClaw would start an agent turn here. We hand the message to the host,
        // which writes it as mail. The agent answers later, by mail.
        run: async ({ adapter }) => {
          const ingest = await adapter.ingest()
          const turn = await adapter.resolveTurn()
          await onTurn({ ingest, ctx: turn.ctxPayload })
        },
      },
      media: {
        saveMediaBuffer: async (buffer, contentType, _kind, maxBytes, name) => {
          if (maxBytes && buffer.length > maxBytes) throw new Error(`attachment larger than ${maxBytes} bytes`)
          const dir = join(stateDir, 'media')
          mkdirSync(dir, { recursive: true })
          const ext = extname(String(name ?? '')).replace(/[^.A-Za-z0-9]/g, '').slice(0, 10)
          const path = join(dir, `${Date.now()}-${randomBytes(4).toString('hex')}${ext}`)
          writeFileSync(path, buffer)
          log?.(`saved attachment ${path}`)
          return { path, contentType }
        },
      },
    },
  }
}
