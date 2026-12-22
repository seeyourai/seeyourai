// A test's server listens on the address its client dials. A server on every address ('::', '0.0.0.0' or no
// hostname) loses 127.0.0.1 to any other listener bound to 127.0.0.1 on the same port, so under load a request
// can reach another test's server. Read from the source: this needs no port, so it runs in a sandbox too.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const EVERY_ADDRESS = [/\bhostname: '(::|0\.0\.0\.0)'/g, /Bun\.serve\(\{\s*port: 0,(?!\s*hostname:)/g]
// These need every address: they dial 127.0.0.1 as one caller and [::1] as another, or test what a sandbox refuses.
const NEEDS_EVERY_ADDRESS = ['device-approval.test.ts', 'login-only.test.ts', 'job-check-phase.test.ts']

describe('test servers', () => {
  test('listen on one address unless the test needs every one', () => {
    const wide = readdirSync(import.meta.dir)
      .filter(f => /\.test\.tsx?$/.test(f) && !NEEDS_EVERY_ADDRESS.includes(f))
      .flatMap(f => {
        const text = readFileSync(join(import.meta.dir, f), 'utf8')
        return EVERY_ADDRESS.flatMap(re => [...text.matchAll(re)].map(m => `${f}:${text.slice(0, m.index).split('\n').length}`))
      })
    expect(wide).toEqual([])
  })
})
