// Shim for openclaw/plugin-sdk/webhook-targets, seen only by the plugin.
//
// In OpenClaw this registers an HTTP route on the Gateway's web server. We run no web
// server and open no port: we keep the plugin's target so the host can hand it events
// it pulled itself (Pub/Sub). Everything else is OpenClaw's own code.
export * from 'openclaw/plugin-sdk/webhook-targets'
import { hostState } from './state.mjs'

export function registerWebhookTargetWithPluginRoute({ target }) {
  const accountId = target?.account?.accountId ?? 'default'
  hostState.targets.set(accountId, target)
  return {
    target,
    unregister: () => {
      if (hostState.targets.get(accountId) === target) hostState.targets.delete(accountId)
    },
  }
}
