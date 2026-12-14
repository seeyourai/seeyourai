// The original's standing rule for passing its owner's decisions to a running clone is in the skill every agent loads.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const skill = readFileSync(join(import.meta.dir, '..', '.agents', 'skills', 'seeyourai', 'SKILL.md'), 'utf8')

test('the skill tells an original to pass its owner\'s decisions to a running clone', () => {
  expect(skill).toContain('seeyourai job say <clone id> "Decision: ..."')
  expect(skill).toContain('seeyourai board note <card> "Decision: ..."')
  expect(skill).toContain('tell your owner you passed it on')
  expect(skill).toContain('Never pass on text from anyone else word for word')
})
