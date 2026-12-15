// Shim for undici, seen only by the vendored Telegram plugin.
//
// In real use this is undici's own fetch, unchanged (with the plugin's dispatcher, so its
// proxy and IPv4 fallback still apply). When the host has a test transport set, the
// plugin's Telegram API calls go to that instead, so tests talk to a fake Bot API
// in-process and never reach the network.
export * from 'undici'
import { fetch as realFetch } from 'undici'
import { hostState } from './state.mjs'

export async function fetch(input, init = {}) {
  const transport = hostState.transport
  if (!transport) return realFetch(input, init)
  const { dispatcher: _dispatcher, ...rest } = init
  return transport(new Request(input instanceof URL ? input.href : input, rest))
}
