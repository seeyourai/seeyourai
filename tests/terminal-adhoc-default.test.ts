import { describe, expect, test } from 'bun:test'
import { DEFAULT_ADHOC_CMD } from '../src/commands/terminal-routes'

// "New terminal" with no command opens the person's own login shell (an admin terminal),
// never an agent.
describe('ad-hoc terminal default', () => {
  test('is not claude', () => {
    expect(DEFAULT_ADHOC_CMD).not.toMatch(/claude/)
  })
  test("runs the user's $SHELL as a login shell", () => {
    const r = Bun.spawnSync(['sh', '-c', DEFAULT_ADHOC_CMD], { env: { SHELL: '/bin/echo', PATH: '/usr/bin:/bin' } })
    expect(r.stdout.toString().trim()).toBe('-l')
  })
  test('falls back to /bin/sh when SHELL is unset', () => {
    const r = Bun.spawnSync(['sh', '-c', `${DEFAULT_ADHOC_CMD.replace(' -l', ' -c "echo fallback"')}`], { env: { PATH: '/usr/bin:/bin' } })
    expect(r.stdout.toString().trim()).toBe('fallback')
  })
})
