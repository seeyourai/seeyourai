// A browser that opens the dashboard from another device before HTTPS is on gets the refusal as a page.

import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, updateAuth } from '../src/access/auth-store.ts'
import { checkHttpsOnly } from '../src/access/https-only.ts'
import { mkdtemp } from './tmp.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

async function ask(path: string, init: { method?: string; accept?: string } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'sya-https-page-'))
  dirs.push(home)
  await updateAuth(authDir(home), async s => ({ ...s, httpsOnly: true }))
  const url = new URL(`http://demo-host:4300${path}`)
  const req = new Request(url.href, { method: init.method ?? 'GET', headers: { host: url.host, accept: init.accept ?? 'text/html,*/*' } })
  return (await checkHttpsOnly({ req, url, peer: '192.0.2.10', authDirPath: authDir(home), tlsServing: false, tlsPort: 4301 }))!
}

test('a page request gets a page, with the same status and nothing from the request in it', async () => {
  const res = await ask('/brain?q=zzmarker')
  expect(res.status).toBe(403)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('content-type')).toContain('text/html')
  const html = await res.text()
  expect(html).toContain('once HTTPS is on')
  expect(html).toContain('seeyourai tls setup')
  for (const w of ['zzmarker', 'demo-host', '4300', '4301', '/brain', 'src=', '<script']) expect(html).not.toContain(w)
})

test('API calls, other methods and requests that do not ask for HTML keep the JSON', async () => {
  for (const [path, init] of [['/api/bots', {}], ['/', { method: 'POST' }], ['/', { accept: 'application/json' }]] as const) {
    const res = await ask(path, init)
    expect(res.status).toBe(403)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'HTTPS is required for other devices, and TLS is not serving on this computer yet. On this computer run: seeyourai tls setup', reason: 'https-only' })
  }
})
