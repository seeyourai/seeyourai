// Imported first by every test file: before any OpenClaw module loads, point HOME at an
// empty folder and OpenClaw's state at a temp folder, and turn off its telemetry. A test
// run must never open the real ~/.openclaw of the computer it runs on.
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isolateOpenClaw } from '../host/isolate.mjs'

export const fakeHome = mkdtempSync(join(tmpdir(), 'connectors-home-'))
process.env.HOME = fakeHome
// A planted, corrupt OpenClaw database where a real install keeps its own. If the SDK ever
// falls back to ~/.openclaw, opening this fails the run; the tests also check it is untouched.
const planted = join(fakeHome, '.openclaw', 'agents', 'main', 'agent')
mkdirSync(planted, { recursive: true })
export const plantedDb = join(planted, 'openclaw-agent.sqlite')
writeFileSync(plantedDb, 'not a database: a connector must never open this file\n')
export const plantedMtimeMs = statSync(plantedDb).mtimeMs
export const sdkStateDir = isolateOpenClaw(mkdtempSync(join(tmpdir(), 'connectors-sdk-state-')))
