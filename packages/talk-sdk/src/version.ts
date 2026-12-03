// The talk SDK's version: the seeyourai release tag it was built at, without the "v"
// (2026.12.1, 2026.12.2-beta.1: packages/talk-sdk/release.ts), or `<last tag>-dev+<sha>` for a build
// that is not a release. build.ts puts it in; run from the harness tree itself (not built) it is
// '0.0.0-dev', and the host's version is the checkout's (src/lib/core/release-version.ts).

declare const __TALK_SDK_VERSION__: string | undefined
export const TALK_SDK_VERSION: string = typeof __TALK_SDK_VERSION__ === 'string' ? __TALK_SDK_VERSION__ : '0.0.0-dev'

declare const __TALK_SDK_SOURCES__: string | undefined
/**
 * The sha256 of the sources a build was made from (`+dev` on a build that is not a release);
 * 'source' when run from the harness tree itself. Not a commit: a build of the same sources at
 * the same version is the same bytes at any commit.
 */
export const TALK_SDK_SOURCES: string = typeof __TALK_SDK_SOURCES__ === 'string' ? __TALK_SDK_SOURCES__ : 'source'
