// The daemon's route inventory, read out of the source: every path its route code names, an example for each
// pattern it matches, and the client's pages. Shared by the tests that walk every route with a given caller
// (tests/login-only.test.ts: a caller that may only sign in; tests/member-access.test.ts: a person's device),
// so a route added later is walked by both without anyone remembering to.

import { expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** What the sign-in page itself needs: the one set of paths a caller that may only sign in is let reach. */
export const SURFACE = ['/login', '/auth/state', '/auth/password', '/icon.svg', '/icon-small.svg', '/api/devices/request', '/api/devices/status']

/** Every path the daemon's route code names, an example for each pattern it matches, and the client's pages. */
export async function everyRoute(): Promise<string[]> {
  const src = join(import.meta.dir, '..', '..', 'src')
  const files = ['commands/daemon.ts', 'commands/web-routes.ts', 'commands/insight-routes.ts', 'commands/history-routes.ts', 'commands/mail-routes.ts', 'commands/quiet-watch-routes.ts', 'commands/terminal-routes.ts', 'commands/voice-routes.ts', 'commands/chat-routes.ts', 'commands/static-routes.ts', 'commands/bot-admin-routes.ts', 'commands/board-routes.ts', 'commands/auth-routes.ts', 'commands/device-routes.ts', 'commands/access-routes.ts', 'commands/chat-ws.ts', 'commands/app-api.ts', 'commands/member-routes.ts', 'commands/people-routes.ts', 'commands/notify-routes.ts', 'commands/push-routes.ts', 'commands/avatar-routes.ts', 'commands/canvas-routes.ts', 'commands/speech-routes.ts', 'ui/App.tsx']
  const paths = new Set<string>()
  let patterns = 0
  for (const f of files) {
    const text = await readFile(join(src, f), 'utf8')
    for (const m of text.matchAll(/(['"`])(\/[A-Za-z][^'"`\s<>{}$\\]*)\1/g)) paths.add(m[2]!)
    if (f !== 'commands/app-api.ts') patterns += [...text.matchAll(/(?:=|\(|\s)\/\^\\\/(?:api|ws|bot)/g)].length
  }
  // Patterns (regexes) need an example by hand. If this count changes, a pattern
  // route was added or removed: add its example below, then update the number.
  expect(patterns).toBe(PATTERN_ROUTES)
  for (const p of [
    '/api/terminal/alphabot', '/api/terminal/alphabot/send', '/api/terminal/alphabot/kill',
    '/api/chat/alphabot', '/api/chat/alphabot/threads', '/api/chat/alphabot/threads/voice', '/api/chat/alphabot/threads/voice/send',
    '/api/chat/alphabot/attachments/a.png', '/api/chat/alphabot/attach', '/api/chat/alphabot%40otherhost/threads',
    '/api/devices/short-signin/add', '/api/devices/short-signin/remove', '/api/devices/short-signin/init',
    '/ws/chat/alphabot/voice', '/ws/chat/alphabot%40otherhost/voice',
    '/api/bot/alphabot/restart', '/api/bot/alphabot/restart-when-idle', '/api/bot/alphabot/send-command', '/api/bot/alphabot/config', '/api/bot/alphabot/provider', '/api/bot/alphabot/provider/models', '/api/bot/alphabot/harness', '/api/bot/alphabot/harness/preflight', '/api/bot/alphabot/harness/switch', '/api/bot/alphabot/telegram', '/api/bot/alphabot/billing', '/api/bot/alphabot/permission-mode', '/api/bot/alphabot/activity', '/api/bot/alphabot%40otherhost/activity', '/api/bot/alphabot/history', '/api/bot/alphabot/model', '/api/bot/alphabot/note-picker', '/api/bot/alphabot/helpers', '/api/bot/alphabot/board', '/api/bot/alphabot/board/feed', '/api/bot/alphabot%40otherhost/board', '/api/bot/alphabot%40otherhost/board/feed', '/api/board/waiting', '/api/board/feed',
    '/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa', '/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa/remove',
    '/api/bot/alphabot/avatar', '/api/bot/alphabot/avatar/reset', '/api/bot/alphabot/picture', '/api/bot/alphabot/picture-image', '/api/bot/alphabot/avatar-still', '/api/bot/alphabot/canvas', '/api/bot/alphabot/canvas/action',
    '/api/bot/alphabot/state', '/api/bot/alphabot/start', '/api/bot/alphabot/stop', '/api/bot/alphabot/interrupt', '/api/bot/alphabot/remove', '/api/new-bot', '/api/new-bot/plan', '/api/new-bot/models', '/api/machine', '/new',
    '/bot/alphabot', '/bot/alphabot/task/task-1', '/bot/alphabot/clone/i-3f9a0c21', '/talk', '/talk/alphabot', '/fleet', '/access', '/terminal', '/mail', '/anything-else',
    '/', '/index.html', '/favicon.ico', '/mcp/', '/mcp/x', '/healthz/x',
    // Ways of spelling a sign-in path that are not that path.
    '/login/', '/login/..%2fapi%2ffleet', '/login%2f..%2fapi/fleet', '//api/devices', '/login/../api/fleet', '/LOGIN', '/login;/api/fleet', '/auth/password/', '/auth/state/x', '/icon.svg/x',
    '/api/devices/request/x', '/api/devices/request/', '/api/devices/status/..', '/auth/', '/api/',
  ]) paths.add(p)
  return [...paths].filter(p => !SURFACE.includes(p) && p !== '/healthz').sort()
}
export const PATTERN_ROUTES = 33
