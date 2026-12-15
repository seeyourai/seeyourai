// Shim for openclaw/plugin-sdk/ssrf-runtime, seen only by the plugin.
//
// In real use this is OpenClaw's guarded fetch, unchanged. When the host has a test
// transport set, the plugin's requests (token, Chat API) go to that instead, so tests
// talk to a fake Google in-process and never reach the network.
export * from 'openclaw/plugin-sdk/ssrf-runtime'
import { fetchWithSsrFGuard as realFetchWithSsrFGuard } from 'openclaw/plugin-sdk/ssrf-runtime'
import { hostState } from './state.mjs'

export async function fetchWithSsrFGuard(params) {
  const transport = hostState.transport
  if (!transport) return realFetchWithSsrFGuard(params)
  params.beforeRequest?.()
  const url = String(params.url)
  const response = await transport(new Request(url, params.init))
  return { response, finalUrl: url, release: async () => {} }
}
