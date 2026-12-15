// What the host shares with its SDK shims. One instance per process: every shim imports
// this same file, and the host fills it in before it loads a plugin.
export const hostState = {
  /** accountId -> the plugin's webhook target (it carries `.ingress`, the plugin's own intake). */
  targets: new Map(),
  /** (options) -> an ingress monitor. Set by the host; see channel-ingress-runtime.mjs. */
  ingressFactory: null,
  /** Optional (Request) -> Promise<Response>. Tests point it at a fake Google; unset in real use. */
  transport: null,
}
