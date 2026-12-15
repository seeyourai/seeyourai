// Shim for openclaw/plugin-sdk/media-runtime, seen only by the vendored Telegram plugin.
//
// In real use this is OpenClaw's saveRemoteMedia, unchanged (with its SSRF guard and pinned
// DNS). When the host has a test transport set, the download goes to that instead and the
// bytes are saved with OpenClaw's own saveMediaBuffer, so tests never reach the network.
export * from 'openclaw/plugin-sdk/media-runtime'
import { saveMediaBuffer, saveRemoteMedia as realSaveRemoteMedia } from 'openclaw/plugin-sdk/media-runtime'
import { hostState } from './state.mjs'

export async function saveRemoteMedia(params) {
  const transport = hostState.transport
  if (!transport) return realSaveRemoteMedia(params)
  const res = await transport(new Request(params.url, { signal: params.requestInit?.signal }))
  if (!res.ok) throw new Error(`media download failed: ${res.status}`)
  const buffer = Buffer.from(await res.arrayBuffer())
  const contentType = res.headers.get('content-type') ?? params.fallbackContentType
  return saveMediaBuffer(buffer, contentType, 'inbound', params.maxBytes, params.originalFilename ?? params.filePathHint)
}
