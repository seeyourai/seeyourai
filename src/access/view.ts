// The words and numbers the dashboard pages show about access. Pure: no files, no node: imports, so src/ui may use it.
//
//   SCOPE_LABELS[device.scope]        "No Terminal", for a device's level
//   scopeAllows(scope, 'POST', path)  may that level call this route (the same table the server asks)
//   signInText(methods, have)         "Use the PIN or a passkey", for a sign-in sheet
//   peerDashboardUrl(host, port)      where another computer's dashboard is

export { APP_VERSION_RE, parseAppReport } from './app-version-shape.ts'
export type { AppReport } from './app-version-shape.ts'
export { peerDashboardUrl } from './peer-url.ts'
export { DEFAULT_DEVICE_SCOPE, FRESH_PROOF_MS, LOCAL_WINDOW_MS, SCOPE_GITHUB_NAMES, SCOPE_LABELS, SCOPE_MEANINGS, scopeAllows, scopeBelow } from './scope-policy.ts'
export type { SessionScope } from './scope-policy.ts'
export { OWNER_ON_PRIMARY, ownerWord, parseSender, shortDeviceId, THIS_COMPUTER } from './sender.ts'
export type { Sender } from './sender.ts'
export { signInText } from './sign-in-text.ts'
export type { SignInMethod } from './sign-in-text.ts'
export { WINDOW_FIELD, WINDOW_HEADER, WINDOW_STORAGE, WINDOW_WS_PREFIX, WINDOW_WS_PROTOCOL } from './window-key.ts'
