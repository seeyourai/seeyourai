import { expect, test } from 'bun:test'
import { BUILT_IN_NAMES, leaks, withoutBuiltIns } from '../examples/demo/kit/check.ts'

// A machine whose agents are named like built-in tools, plus one that is not.
const machine = ['codex', 'Antigravity', 'grok', 'ollama', 'claude', 'seeyourai', 'orchardbot', 'mybox-host']

test('a built-in tool name alone does not fail a picture', () => {
  expect(leaks('<li>Runs on: codex, antigravity, grok, ollama, claude</li>', machine)).toEqual([])
})

test('the other values of the same machine are still flagged', () => {
  const bad = leaks('<li>codex</li><b>orchardbot</b> on mybox-host', machine)
  expect(bad).toContain('matches this machine: orchardbot')
  expect(bad).toContain('matches this machine: mybox-host')
})

test('only the built-in names are dropped', () => {
  expect(withoutBuiltIns(machine)).toEqual(['orchardbot', 'mybox-host'])
  expect(BUILT_IN_NAMES).toContain('codex')
})
