import { expect, test } from 'bun:test'
import { hardwareLeaks, type RealHardware } from '../examples/demo/kit/check.ts'

// The tool's own code is loaded by a computed path, as the stage is (it starts the dashboard).
const lib = (f: string) => import(`../tools/media/lib/${f}`)
const GB = 1024 ** 3

test('a stage with no figures of its own gets the invented ones, from one place', async () => {
  const { exampleInsights, EXAMPLE_DISK, EXAMPLE_SPECS } = await lib('example-machine.ts')
  const got = await exampleInsights('demo-host', 1_800_000_000_000).get()
  expect(got.computer).toBe('demo-host')
  expect(got.disk).toEqual(EXAMPLE_DISK)
  expect(got.specs).toEqual(EXAMPLE_SPECS)
  expect(got.usage.agents).toEqual([])
})

test('a stage can still pass its own sizes', async () => {
  const { exampleInsights, exampleAgentUsage, warmed } = await lib('example-machine.ts')
  const now = 1_800_000_000_000
  const cache = await warmed(exampleInsights('demo-host', now, [exampleAgentUsage('helperbot', [1, 0, 0, 0, 0], 1, now)]))
  expect((await cache.get()).usage.agents.map((a: { name: string }) => a.name)).toEqual(['helperbot'])
})

test('startExample puts the example insights under every stage, before the stage\'s own extra', async () => {
  const src = await Bun.file(`${import.meta.dir}/../tools/media/lib/serve-kit.ts`).text()
  expect(src.indexOf('insights: await warmed(exampleInsights(')).toBeGreaterThan(0)
  expect(src.indexOf('insights: await warmed(exampleInsights(')).toBeLessThan(src.indexOf('...o.extra'))
})

const real: RealHardware = { os: 'macOS', osVersions: ['99.1', '77.5.0'], uptimeSec: 5 * 86400 + 2 * 3600 + 120, diskTotalBytes: 931.5 * GB }

test('the safety net refuses the real OS version with uptime, and the real disk', () => {
  const page = 'Specs\nmacOS 99.1 · up 5d 2h\n123.4 GB free of 931.5 GB'
  expect(hardwareLeaks(page, real)).toEqual([
    'the real OS version and uptime of this machine: macOS 99.1 · up 5d 2h',
    'the real disk of this machine: free of 931.5 GB',
  ])
})

test('the kernel\'s version counts too: a stage falls back to it', () => {
  expect(hardwareLeaks('macOS 77.5.0 · up 5d 2h', real)).toEqual(['the real OS version and uptime of this machine: macOS 77.5.0 · up 5d 2h'])
})

test('the safety net lets the example figures through, and a real version with another uptime', async () => {
  const { EXAMPLE_DISK, EXAMPLE_SPECS } = await lib('example-machine.ts')
  const page = `${EXAMPLE_SPECS.os} ${EXAMPLE_SPECS.osVersion} · up 3d 4h\n87.0 GB free of 640.0 GB\nmacOS 99.1 · up 1d 0h`
  expect(EXAMPLE_DISK.totalBytes).toBe(640 * GB)
  expect(hardwareLeaks(page, real)).toEqual([])
})
