// The dashboard puts the talk SDK's styles in front of its own, and a missing file would only
// leave the talk page unstyled, with no error. So the path it reads must be a real file.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { assets } from '../src/lib/core/assets.ts'
import { TALK_SDK_CSS } from '../src/commands/static-routes.ts'

test("the talk SDK's styles are where the dashboard reads them", () => {
  expect(readFileSync(assets().path(TALK_SDK_CSS), 'utf8')).toContain('.psdk-')
})
