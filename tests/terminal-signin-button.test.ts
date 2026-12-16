import { expect, test } from 'bun:test'
import { initialTerminalMode, refusalButton, terminalReturnPath } from '../src/ui/terminal-signin.ts'

test('not signed in: the button is Sign in, going to /login and back to this same terminal on the Full terminal tab', () => {
  const b = refusalButton('no-session', '/terminal', '?bot=helperbot')
  expect(b?.label).toBe('Sign in')
  expect(b?.href).toBe(`/login?confirm=1&next=${encodeURIComponent('/terminal?bot=helperbot&term=full')}`)
  const next = new URL(b!.href, 'http://demo-host').searchParams.get('next')!
  expect(next).toBe('/terminal?bot=helperbot&term=full')
})

test('the return path keeps the route and query, and a clone route too', () => {
  expect(terminalReturnPath('/terminal', '')).toBe('/terminal?term=full')
  expect(terminalReturnPath('/terminal', '?bot=helperbot&term=full')).toBe('/terminal?bot=helperbot&term=full')
  expect(terminalReturnPath('/bots/helperbot/instances/i-0123abcd', '')).toBe('/bots/helperbot/instances/i-0123abcd?term=full')
})

test('the return path opens the Full terminal tab; a plain page opens the line view', () => {
  expect(initialTerminalMode('?bot=helperbot&term=full')).toBe('full')
  expect(initialTerminalMode('?bot=helperbot')).toBe('lines')
  expect(initialTerminalMode('')).toBe('lines')
})

test('signed in but this device is off: the button goes to Sign-in & devices; other refusals get no button', () => {
  expect(refusalButton('device-off', '/terminal', '?bot=helperbot')).toEqual({ label: 'Open Sign-in & devices', href: '/access' })
  expect(refusalButton('instance-off', '/terminal', '')).toBeNull()
  expect(refusalButton(undefined, '/terminal', '')).toBeNull()
})
