// Terse, phone-first operator messages — PLAIN TEXT (no parse_mode). Short sha as
// text (no hyperlink, no full hash), dashboards as full http:// URLs so Telegram
// auto-links them, header as the <bot>@<host> mail address, no date/Model/Listening.
import { test, expect, describe } from 'bun:test'
import { buildBackOnlineMessage, operatorIdentity } from '../src/lib/channels/operator-message.ts'
import { tildeify } from '../src/lib/core/paths.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'

describe('operatorIdentity + tildeify', () => {
  test('operatorIdentity is the <bot>@<host> mail address', () => {
    expect(operatorIdentity('alphabot', 'alphabot')).toBe('alphabot@alphabot')
    expect(operatorIdentity('betabot', 'linuxbox')).toBe('betabot@linuxbox')
  })
  test('tildeify collapses the home dir', () => {
    expect(tildeify(join(homedir(), 'Development', 'seeyourai'))).toBe('~/Development/seeyourai')
    expect(tildeify('/opt/elsewhere')).toBe('/opt/elsewhere')
  })
})

describe('buildBackOnlineMessage — plain text, matches the operator’s target', () => {
  const base = {
    botName: 'alphabot',
    host: 'alphabot',
    branch: 'main',
    shortSha: '3f11761',
    harnessDir: '~/Development/seeyourai',
    lanIp: '192.0.2.35',
    tailscaleIp: '100.101.102.103',
    port: 4300,
  }

  test('exact three-line shape', () => {
    const m = buildBackOnlineMessage(base)
    expect(m).toBe(
      '✅ alphabot@alphabot back online\n' +
        'seeyourai main@3f11761 · ~/Development/seeyourai\n' +
        'Dashboard: LAN http://192.0.2.35:4300 · Tailscale http://100.101.102.103:4300',
    )
  })

  test('NO markup at all — no HTML tags, no markdown link syntax', () => {
    const m = buildBackOnlineMessage(base)
    expect(m).not.toContain('<a')
    expect(m).not.toContain('</a>')
    expect(m).not.toContain('](') // markdown link
  })

  test('dashboards carry the http:// scheme so Telegram auto-links them, IPs visible', () => {
    const m = buildBackOnlineMessage(base)
    expect(m).toContain('http://192.0.2.35:4300')
    expect(m).toContain('http://100.101.102.103:4300')
  })

  test('short sha is plain text; no full 40-char hash, no bare commit URL', () => {
    const m = buildBackOnlineMessage(base)
    expect(m).toContain('main@3f11761')
    expect(m).not.toMatch(/[0-9a-f]{40}/)
    expect(m).not.toContain('/commit/')
  })

  test('no date/clock, no Model:, no Listening., names harness repo not brain', () => {
    const m = buildBackOnlineMessage(base)
    expect(m).not.toMatch(/\bAM\b|\bPM\b/)
    expect(m).not.toMatch(/\d{2}\/\d{2}\/\d{4}/)
    expect(m).not.toContain('Model')
    expect(m).not.toContain('Listening')
    expect(m).toContain('seeyourai main@')
    expect(m).not.toContain('my-bots')
  })

  test('recovery note only after a crash-loop', () => {
    expect(buildBackOnlineMessage({ ...base, recovery: 0 })).not.toContain('recovered')
    expect(buildBackOnlineMessage({ ...base, recovery: 1 })).toContain('recovered after 1 fast exit')
    expect(buildBackOnlineMessage({ ...base, recovery: 3 })).toContain('recovered after 3 fast exits')
  })

  test('only-available dashboards are shown (no LAN → Tailscale only)', () => {
    const m = buildBackOnlineMessage({ ...base, lanIp: undefined })
    expect(m).toContain('Dashboard: Tailscale http://100.101.102.103:4300')
    expect(m).not.toContain('LAN')
  })
})
