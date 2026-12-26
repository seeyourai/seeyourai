// Terse, phone-first operator messages — PLAIN TEXT (no parse_mode). Short sha as
// text (no hyperlink, no full hash), dashboards as full http:// URLs so Telegram
// auto-links them, header as the <bot>@<host> mail address, no date/Model/Listening.
import { test, expect, describe } from 'bun:test'
import { buildBackOnlineMessage, operatorIdentity } from '../src/session/back-online.ts'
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

describe('buildBackOnlineMessage', () => {
  const base = { botName: 'helperbot', host: 'demo-host', link: 'https://demo-host.example.com' }

  test('who, that it is back, why when known, one link, in plain text', () => {
    expect(buildBackOnlineMessage(base)).toBe('✅ helperbot@demo-host is back online\nDashboard: https://demo-host.example.com')
    const m = buildBackOnlineMessage({ ...base, why: 'The computer restarted.' })
    expect(m.split('\n')[1]).toBe('The computer restarted.')
    expect(m).not.toContain('<a')
    expect(m).not.toContain('](')
  })

  test('no link, no unknown host', () => {
    expect(buildBackOnlineMessage({ botName: 'helperbot', host: '?' })).toBe('✅ helperbot is back online')
  })
})
