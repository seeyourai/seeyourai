// The member allowlist (access/member-policy): pure, so every row is a table entry.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MEMBER_RULES, memberAllows, memberDeniedResponse, type MemberCtx } from '../src/access/member-policy.ts'
import { classifyRoute, isGrantableScope, isSessionScope, ROUTE_SCOPE_RULES, scopeAllows, SESSION_SCOPES } from '../src/access/scope-policy.ts'
import { saveAttachment } from '../src/chat/attachments.ts'
import { copyOutboundFiles } from '../channels/web/outbound.ts'
import { cleanAttachmentId } from '../src/chat/thread-id.ts'

const ALEX = 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa'
const ROBIN = 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb'
const alex: MemberCtx = { personId: ALEX, agents: ['helperbot'] }
const U = (p: string) => new URL(`http://demo-host:4300${p}`)
const T = `${ALEX}-a1b2c3d4`

type Row = [method: string, path: string, allowed: boolean]
const rows: Row[] = [
  // the person's agent, own threads
  ['GET', '/api/chat/helperbot/threads', true],
  ['POST', '/api/chat/helperbot/threads', true],
  ['GET', `/api/chat/helperbot/threads/${ALEX}`, true],
  ['GET', `/api/chat/helperbot/threads/${T}?limit=20&before=x`, true],
  ['GET', `/api/chat/helperbot/threads/${T}/search?q=hi`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/send`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/attach`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/react`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/edit`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/delete`, true],
  ['POST', `/api/chat/helperbot/threads/${T}/answer`, true],
  ['GET', `/ws/chat/helperbot/${ALEX}`, true],
  ['GET', '/api/bot/helperbot/picture-image', true],
  ['HEAD', '/api/bot/helperbot/picture-image', true],
  // the static rule alone: never `//`, a `%`, or api/ws/auth/mcp as the first segment in any case
  ['GET', '/', true],
  ['GET', '/assets/app.js', true],
  ['GET', '//api/devices', false],
  ['GET', '//assets/app.js', false],
  ['GET', '/assets/a%2fb.js', false],
  ['GET', '/login%2f..%2fapi/fleet', false],
  ['GET', '/API/fleet', false],
  ['GET', '/Api/fleet', false],
  ['GET', '/WS/terminal/helperbot', false],
  ['GET', '/Auth/state', false],
  ['GET', '/MCP', false],
  ['GET', '/mcp/x', false],
  ['GET', '/api', false],
  ['GET', '/apiary/page', true],
  // another agent, a made-up one, a remote one, encodings, dot forms
  ['GET', '/api/chat/gardenbot/threads', false],
  ['GET', '/api/chat/nosuchbot/threads', false],
  ['GET', '/api/chat/helperbot@demo-host/threads', false],
  ['GET', '/api/chat/helperbot%40demo-host/threads', false],
  ['GET', '/api/chat/%67ardenbot/threads', false],
  ['GET', '/api/chat/gardenbot%00/threads', false],
  ['GET', '/api/chat/helperbot%00/threads', false],
  ['GET', '/api/chat/%/threads', false],
  ['GET', '/api/chat/helperbot%2F..%2Fgardenbot/threads', false],
  ['GET', '/api/chat/../threads', false],
  ['GET', '/api/chat/%2e%2e/threads', false],
  ['GET', `/ws/chat/gardenbot/${ALEX}`, false],
  ['GET', '/api/bot/gardenbot/picture-image', false],
  // thread ids
  ['GET', `/api/chat/helperbot/threads/${ROBIN}`, false],
  ['GET', `/api/chat/helperbot/threads/${ROBIN}-a1b2c3d4`, false],
  ['GET', '/api/chat/helperbot/threads/main', false],
  ['GET', '/api/chat/helperbot/threads/voice', false],
  ['GET', '/api/chat/helperbot/threads/i-0123abcd', false],
  ['GET', '/api/chat/helperbot/threads/!!!', false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}!`, false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}%21`, false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}%00`, false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}x`, false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}/`, false],
  ['GET', `/api/chat/helperbot/threads/${'x'.repeat(70)}`, false],
  ['GET', `/api/chat/helperbot/threads/${ALEX}-${'x'.repeat(60)}`, false],
  ['GET', '/api/chat/helperbot/threads/%', false],
  ['POST', '/api/chat/helperbot/threads/main/send', false],
  ['GET', '/ws/chat/helperbot/main', false],
  ['GET', `/ws/chat/helperbot/${ROBIN}`, false],
  // the `main` aliases are not on the list
  ['GET', '/api/chat/helperbot', false],
  ['POST', '/api/chat/helperbot/send', false],
  // attachments
  ['GET', `/api/chat/helperbot/attachments/${ALEX}-0a1b2c3d.png`, true],
  ['GET', `/api/chat/helperbot/attachments/${T}-0a1b2c3d.webm`, true],
  ['GET', `/api/chat/helperbot/attachments/${T}-out-0a1b2c3d.pdf`, true],
  ['GET', `/api/chat/helperbot/attachments/${T}-0a1b2c3d.html?view=1`, true],
  ['GET', `/api/chat/helperbot/attachments/${ROBIN}-0a1b2c3d.png`, false],
  ['GET', '/api/chat/helperbot/attachments/main-0a1b2c3d.png', false],
  ['GET', `/api/chat/helperbot/attachments/${ALEX}.png`, false],
  ['GET', `/api/chat/helperbot/attachments/${ALEX}-..%2F..%2Fx.png`, false],
  ['GET', `/api/chat/helperbot/attachments/${ALEX}-a..b.png`, false],
  ['GET', `/api/chat/helperbot/attachments/${ALEX}-a%00.png`, false],
  ['GET', '/api/chat/helperbot/attachments/.hidden', false],
  ['GET', `/api/chat/gardenbot/attachments/${ALEX}-0a1b2c3d.png`, false],
  // voice
  ['POST', '/api/voice/transcribe?bot=helperbot', true],
  ['POST', '/api/voice/transcribe', false],
  ['POST', '/api/voice/transcribe?bot=gardenbot', false],
  ['POST', '/api/voice/transcribe?bot=helperbot&bot=gardenbot', false],
  ['POST', '/api/voice/transcribe?bot=helperbot@demo-host', false],
  ['GET', '/api/voice', true],
  ['POST', '/api/voice/speak', true],
  ['GET', '/api/speech', true],
  ['POST', '/api/voice/speed', false],
  // small shared routes
  ['GET', '/api/me', true],
  ['GET', '/api/access', true],
  ['GET', '/api/notify/feed?kinds=permission', true],
  ['POST', '/api/applog', true],
  ['POST', '/api/devices/app-version', true],
  ['GET', '/api/push/key', true],
  ['POST', '/api/push/subscribe', true],
  ['POST', '/api/push/unsubscribe', true],
  ['POST', '/api/notify/read', true],
  ['GET', '/api/notify/read', false],
  ['GET', '/api/notify/settings', false],
  // pages
  ['GET', '/', true],
  ['GET', '/m/helperbot', true],
  ['GET', '/assets/app.js', true],
  ['GET', '/login', true],
  ['POST', '/auth/logout', true],
  ['GET', '/auth/state', true],
  // everything else: refused
  ['GET', '/api/bots', false],
  ['GET', '/api/fleet', false],
  ['GET', '/api/bot-states', false],
  ['GET', '/api/activity', false],
  ['GET', '/api/identity', false],
  ['GET', '/api/mail', false],
  ['GET', '/api/usage', false],
  ['GET', '/api/devices', false],
  ['GET', '/api/bot/helperbot/state', false],
  ['GET', '/api/bot/helperbot/canvas', false],
  ['POST', '/api/bot/helperbot/canvas/action', false],
  ['POST', '/api/bot/helperbot/restart', false],
  ['GET', '/api/bot/helperbot/history', false],
  ['GET', '/api/terminal', false],
  ['GET', '/ws/terminal/x', false],
  ['POST', '/api/workers/demo-linux/terminal', false], ['POST', '/api/workers/demo-linux/terminal/end', false], ['GET', '/ws/worker-terminal/demo-linux', false],
  ['POST', '/api/workers/slots-asked/s-0a1b2c3d/undo', false],
  ['POST', '/api/workers/demo-linux/claude-login', false], ['GET', '/api/workers/demo-linux/busy', false], ['GET', '/api/workers/this-computer/busy?days=7', false],
  ['POST', '/mcp', false],
  ['GET', '/api/people', false],
  ['POST', '/api/devices/approve', false],
  ['POST', '/api/devices/scope', false],
  ['POST', '/api/access/profile', false],
  ['GET', '/api/worker/jobs', false],
  // methods not on the rule
  ['DELETE', `/api/chat/helperbot/threads/${T}`, false],
  ['PUT', `/api/chat/helperbot/threads/${T}`, false],
  ['POST', `/api/chat/helperbot/threads/${T}`, false],
  ['GET', `/api/chat/helperbot/threads/${T}/send`, false],
  ['DELETE', '/api/chat/helperbot/threads', false],
  ['PUT', '/api/me', false],
  ['POST', '/api/me', false],
  ['PATCH', '/api/push/subscribe', false],
  ['POST', `/api/chat/helperbot/attachments/${T}-0a1b2c3d.png`, false],
  ['DELETE', '/api/bot/helperbot/picture-image', false],
  ['GET', '/api/bot/helperbot/note-picker', false],
  ['POST', '/api/bot/helperbot/note-picker', false],
]

describe('memberAllows', () => {
  for (const [method, path, allowed] of rows) {
    test(`${allowed ? 'allows' : 'refuses'} ${method} ${path}`, () => {
      expect(memberAllows(alex, method, U(path))).toBe(allowed)
    })
  }

  test('a person with several agents reaches each of them and no other', () => {
    const two: MemberCtx = { personId: ALEX, agents: ['helperbot', 'gardenbot'] }
    expect(memberAllows(two, 'GET', U('/api/chat/gardenbot/threads'))).toBe(true)
    expect(memberAllows(two, 'GET', U('/api/chat/otherbot/threads'))).toBe(false)
  })

  test('a person with no agents reaches no chat', () => {
    const none: MemberCtx = { personId: ALEX, agents: [] }
    expect(memberAllows(none, 'GET', U('/api/chat/helperbot/threads'))).toBe(false)
    expect(memberAllows(none, 'POST', U('/api/voice/transcribe?bot='))).toBe(false)
  })

  test('a person id that is not a person id reaches nothing, not even the pages', () => {
    for (const personId of ['', 'main', 'per_x', 'PER_AAAAAAAAAAAAAAAAAAAAAAAAAA', 'dev_aaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      expect(memberAllows({ personId, agents: ['helperbot'] }, 'GET', U('/'))).toBe(false)
    }
  })

  test("one person never reaches another's prefix", () => {
    const robin: MemberCtx = { personId: ROBIN, agents: ['helperbot'] }
    expect(memberAllows(robin, 'GET', U(`/api/chat/helperbot/threads/${ALEX}`))).toBe(false)
    expect(memberAllows(robin, 'GET', U(`/api/chat/helperbot/threads/${ROBIN}`))).toBe(true)
  })

  test('every rule has a label, and the refusal is one fixed 403', async () => {
    for (const r of MEMBER_RULES) expect(r.label.length).toBeGreaterThan(0)
    const a = memberDeniedResponse()
    expect(a.status).toBe(403)
    expect((await a.json() as { reason: string }).reason).toBe('member-denied')
  })
})

describe("the 'member' level in scope-policy", () => {
  // One real path per ROUTE_SCOPE_RULES label: a new rule has to be given an example here.
  const EXAMPLES: Record<string, string> = {}
  const examples: [string, string][] = [
    ['terminal API', '/api/terminal'], ['terminal access check', '/api/terminal-access'], ['terminal websocket', '/ws/terminal/x'], ['open a terminal on a worker', '/api/workers/demo-linux/terminal'], ['sign in a Claude account on a worker', '/api/workers/demo-linux/claude-login'], ['worker terminal websocket', '/ws/worker-terminal/demo-linux'], ['how busy a computer is', '/api/workers/demo-linux/busy'], ['undo an agent\'s change to jobs at once', '/api/workers/slots-asked/s-0a1b2c3d/undo'],
    ['agent send-command (tmux)', '/api/bot/helperbot/send-command'], ['instances list', '/api/instances'], ['end an instance', '/api/instances/i-0123abcd/end'],
    ['computers let in', '/api/access/hosts'], ['people the owner lets in', '/api/people'], ['access trust settings', '/api/access/pin'], ['device management', '/api/devices/approve'], ['fingerprint key status', '/api/devices/key/status'], ['fingerprint key enrol and proof', '/api/devices/key/enroll/begin'], ['remove a fingerprint key', '/api/devices/key/remove'],
    ["the agent's brain changes", '/api/brain-changes/c-0123abcd/accept'], ['memory held for the owner', '/api/brain-changes/held'], ["the owner's view of the brain", '/api/brain-view/note'], ['withdraw a proposed rule', '/api/brain-changes/c-0123abcd/withdraw'], ['a new version of a proposal', '/api/brain-changes/c-0123abcd/replace'], ["approve a schedule's check", '/api/schedules/check-approval'], ['passkey enrolment', '/auth/register/begin'],
    ['MCP endpoint', '/mcp'], ['agent browser live view websocket', '/ws/browser/x'], ['agent browser routes', '/api/bot/helperbot/browser'],
    ['agent context breakdown', '/api/bot/helperbot/context'], ['agent full history (chat, channels and work sessions)', '/api/bot/helperbot/history'],
    ['healthz', '/healthz'], ['auth state', '/auth/state'], ['logout', '/auth/logout'], ['sign-in credential checks', '/auth/pin'],
    ['device pairing request/status', '/api/devices/request'], ['device app version report', '/api/devices/app-version'], ['client error log', '/api/applog'],
    ['chat API', '/api/chat/helperbot/threads'], ['chat websocket', '/ws/chat/helperbot/main'], ['voice API', '/api/voice'], ['speech setup status', '/api/speech'],
    ['agent canvas state', '/api/bot/helperbot/canvas'], ['agent canvas tap', '/api/bot/helperbot/canvas/action'],
    ['access summary', '/api/access'], ['who I am and my agents', '/api/me'], ['fleet and machine info', '/api/bots'], ['dashboard telemetry', '/api/usage'], ['release and app info', '/api/android/latest'],
    ['read-only agent files', '/api/bot-files'], ['read-only schedules', '/api/schedules'], ['read-only boards', '/api/boards'], ['read-only mail and peers', '/api/mail'],
    ['read-only notifications', '/api/notify/feed'], ['what this person has read', '/api/notify/read'], ['avatar assets', '/api/avatar-stills'], ['read-only agent activity and board', '/api/bot/helperbot/activity'],
    ['agent image picture', '/api/bot/helperbot/picture-image'], ['read-only agent states, many at once', '/api/bot-states'], ['read-only agent details', '/api/bot/helperbot/state'],
    ['computer specs, disk and what seeyourai takes', '/api/computer/insights'], ['measure sizes again', '/api/computer/insights/refresh'], ['check the sources under a /why answer', '/api/bot-why-sources'], ['devices list', '/api/devices'],
    ['agent config read', '/api/bot/helperbot/config'], ['agent settings reads', '/api/bot/helperbot/billing'], ['agent SDK transcript', '/api/bot/helperbot/sdk-transcript'],
    ['schedule source and check output', '/api/schedules/source'], ['old builds that could go', '/api/runtime/old-builds'], ['what each agent can reach', '/api/exposure'], ['API keys', '/api/api-keys'],
    ['agent folders', '/api/bot-groups'], ['agent reports', '/api/reports'], ['computer was off notice', '/api/gap-notice'], ['helpers list and steps', '/api/bot/helperbot/helpers'], ['setup and fleet reads', '/api/brain-folder'],
    ['agent login service', '/api/bot/helperbot/service'], ['dashboard login service', '/api/daemon-service'], ['channels check and delivery default', '/api/channels-check'],
    ['what an agent follows from the computer', '/api/bot/helperbot/inheritance'], ['settings every agent follows', '/api/install-defaults'], ["this computer's Steward", '/api/maintainer'], ['a settings change for the owner to answer', '/api/maintainer/propose'], ['turn the Steward on or off', '/api/maintainer/switch'], ['who may talk to the Steward from the primary', '/api/maintainer/primary'], ['let the primary talk to the Steward', '/api/maintainer/primary'], ["say hello to a new computer's Steward", '/api/maintainer/hello'], ['a change the Steward makes and the owner can undo', '/api/maintainer/do'], ['what each model tier is good at', '/api/model-tiers'],
    ['agents answer for themselves in macOS warnings', '/api/own-responsibility'], ['keep Tailscale connected', '/api/keep-tailscale'], ['agent admin mutations', '/api/bot/helperbot/restart'], ['agent lifecycle', '/api/new-bot'],
    ['board mutations', '/api/bot/helperbot/board'], ['boards and schedules mutations', '/api/boards'], ['dashboard mutations', '/api/mail'],
    ['worker and job routes', '/api/jobs'], ['work the queue, status', '/api/queue'], ['work the queue, stop', '/api/queue/stop'], ['work the queue, start', '/api/queue/work'],
    ['jobs on this computer, read', '/api/local-jobs'], ['jobs on this computer, change', '/api/local-jobs'], ['is background running alive', '/api/background'], ['start background running again', '/api/background/fix'], ['Buzz setting, read', '/api/buzz'], ['Buzz setting, change', '/api/buzz'], ['static assets and SPA pages', '/index.html'],
  ]
  for (const [label, path] of examples) EXAMPLES[label] = path

  test('every ROUTE_SCOPE_RULES rule has an example here, so a new rule must be thought about', () => {
    for (const r of ROUTE_SCOPE_RULES) expect([r.label, r.label in EXAMPLES]).toEqual([r.label, true])
  })

  test('the Jobs page\'s read is one of the job routes, refused like them', () => {
    expect(classifyRoute('GET', '/api/jobs/overview')).toBe(classifyRoute('GET', '/api/jobs'))
    expect(scopeAllows('member', 'GET', '/api/jobs/overview')).toBe(false)
    expect(memberAllows(alex, 'GET', U('/api/jobs/overview'))).toBe(false)
  })

  test('Run next on a waiting job is one of the job routes, refused like them', () => {
    const path = '/api/jobs/j-0123456789/run-next'
    expect(classifyRoute('POST', path)).toBe(classifyRoute('GET', '/api/jobs'))
    expect(scopeAllows('member', 'POST', path)).toBe(false)
    expect(memberAllows(alex, 'POST', U(path))).toBe(false)
  })

  test('scopeAllows refuses a member every method on an example of every rule', () => {
    for (const r of ROUTE_SCOPE_RULES) {
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        expect([r.label, method, scopeAllows('member', method, EXAMPLES[r.label]!)]).toEqual([r.label, method, false])
      }
    }
    expect(classifyRoute('GET', '/api/chat/helperbot/threads')).toBe('chat') // the rule exists; a member still does not get it from here
  })

  test('member is never stored, grantable or read from disk', () => {
    expect(isSessionScope('member')).toBe(false)
    expect(isGrantableScope('member')).toBe(false)
    expect(SESSION_SCOPES).not.toContain('member')
  })
})

describe('attachment names start with their thread id (the assumption the policy relies on)', () => {
  const dirs: string[] = []
  afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-member-')); dirs.push(d); return d }

  test('an upload is <thread>-<hex><ext>', async () => {
    const home = await tmp()
    const a = await saveAttachment(home, 'helperbot', T, new Uint8Array([1, 2, 3]), { filename: 'photo.png', contentType: 'image/png' })
    expect(a.id.startsWith(T + '-')).toBe(true)
    expect(cleanAttachmentId(a.id)).toBe(a.id)
    expect(memberAllows(alex, 'GET', U(`/api/chat/helperbot/attachments/${a.id}`))).toBe(true)
  })

  test('a file the agent sends back is <thread>-out-<hex><ext>', async () => {
    const dir = await tmp()
    const src = join(dir, 'report.pdf')
    await writeFile(src, 'x')
    const out = copyOutboundFiles(join(dir, 'att'), T, [src], { kind: 'any' } as never)
    const id = out[0]!.path.split('/').pop()!
    expect(id.startsWith(T + '-out-')).toBe(true)
    expect(memberAllows(alex, 'GET', U(`/api/chat/helperbot/attachments/${id}`))).toBe(true)
  })
})
