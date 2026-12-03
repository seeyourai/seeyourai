// @seeyourai/talk-sdk/server — for an app's own SERVER (Node 18+ or Bun): a typed client for the
// harness's app talk API (docs/app-talk-api.md), which a browser may not call, and the install
// check. No dependencies, nothing about what an app is for.

export { TALK_SDK_SOURCES, TALK_SDK_VERSION } from './version.ts'
export * from './app-talk-client.ts'
export { checkInstall, compareVersions, pinFromSpec, readTarball, type CheckResult } from './check.ts'
