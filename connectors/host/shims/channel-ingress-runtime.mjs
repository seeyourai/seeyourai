// Shim for openclaw/plugin-sdk/channel-ingress-runtime, seen only by the plugin.
//
// OpenClaw's version queues inbound events in the Gateway's SQLite state database. Ours
// hands each event to the host, which owns durability: an event is acknowledged to its
// source (Pub/Sub) only after it has become a mail file, and a ledger stops repeats.
export * from 'openclaw/plugin-sdk/channel-ingress-runtime'
import { hostState } from './state.mjs'

export function createStandardRawEventIngressMonitor(options) {
  if (!hostState.ingressFactory) throw new Error('connectors host: no ingress factory set before the plugin started')
  return hostState.ingressFactory(options)
}
