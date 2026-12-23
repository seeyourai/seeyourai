// A stand-in for chrome-headless-shell: it answers the debugging pipe (descriptors 3 and 4) as the browser does, and writes down
// what it was asked. What a page does is in its path. Used by tests/look.test.ts.

import { appendFileSync, createReadStream, writeSync } from 'node:fs'

const log = process.argv[2]!
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const say = (m: object) => { writeSync(4, `${JSON.stringify(m)}\0`) }
let n = 0
let looks = 0
let hung = false
let path = ''
let rest = ''

function answer(m: { id: number; method: string; params: Record<string, any>; sessionId?: string }): void {
  const { sessionId } = m
  if (path === '/hangs' && hung) return // nothing at all is answered any more
  const ok = (result: object = {}) => say({ id: m.id, result, ...(sessionId ? { sessionId } : {}) })
  const event = (method: string, params: object) => say({ method, params, sessionId })
  appendFileSync(log, `${JSON.stringify([m.method, m.params])}\n`)
  switch (m.method) {
    case 'SystemInfo.getInfo': return ok({ gpu: { auxAttributes: { glRenderer: process.env.FAKE_RENDERER ?? '' } } })
    case 'Target.createBrowserContext': return ok({ browserContextId: `c${++n}` })
    case 'Target.createTarget': return ok({ targetId: `t${n}` })
    case 'Target.attachToTarget': return ok({ sessionId: `s${n}` })
    case 'Page.getFrameTree': return ok({ frameTree: { frame: { id: 'f', loaderId: 'blank' } } })
    case 'Page.setLifecycleEventsEnabled': ok(); return event('Page.lifecycleEvent', { frameId: 'f', loaderId: 'blank', name: 'load' })
    case 'Page.addScriptToEvaluateOnNewDocument': return ok({ identifier: 'seed' })
    case 'Page.captureScreenshot': if (path === '/hangs') { hung = true; return } return ok({ data: PNG })
    case 'Page.navigate': {
      path = new URL(m.params.url).pathname
      if (path === '/dies') process.exit(1)
      if (path === '/refused') return ok({ errorText: 'net::ERR_CONNECTION_REFUSED' })
      ok({ loaderId: 'l' })
      event('Network.requestWillBeSent', { requestId: 'doc', request: { method: 'GET', url: m.params.url } })
      event('Network.responseReceived', { requestId: 'doc', loaderId: 'l', frameId: 'f', type: 'Document', response: { url: m.params.url, status: path === '/missing' ? 404 : 200 } })
      if (path === '/slow') return
      event('Network.loadingFinished', { requestId: 'doc' })
      if (path === '/crash') return event('Inspector.targetCrashed', {})
      if (path === '/bad') {
        event('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: board is\nundefined' } } })
        event('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'no sound' }, { type: 'number', value: 7 }] })
        event('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'only a log' }] })
        event('Network.requestWillBeSent', { requestId: 'font', request: { method: 'GET', url: 'https://fonts.example.com/a.woff' } })
        event('Network.loadingFailed', { requestId: 'font', errorText: 'net::ERR_ACCESS_DENIED' })
        event('Page.javascriptDialogOpening', { type: 'alert', message: 'hello' })
      }
      return event('Page.lifecycleEvent', { frameId: 'f', loaderId: 'l', name: 'load' })
    }
    case 'Runtime.evaluate': {
      const e = String(m.params.expression)
      if (e.includes('scrollWidth')) return ok({ result: { value: { title: `page ${path}`, wide: path === '/bad', width: 1280, full: path === '/bad' ? 1500 : 1280, by: path === '/bad' ? ['div.hero'] : [] } } })
      if (e.includes('activeElement')) return ok({ result: { value: true } })
      if (e.includes('#busy') || (e.includes('#under') && ++looks > 1)) return // too busy to answer
      return ok({ result: { value: e.includes('#never') ? null : e.includes('#under') ? { covered: 'div#veil' } : { x: 10, y: 20 } } })
    }
    default: return ok({ product: 'demo' })
  }
}

createReadStream('', { fd: 3 }).on('data', c => {
  rest += String(c)
  for (let nul: number; (nul = rest.indexOf('\0')) >= 0;) { const m = rest.slice(0, nul); rest = rest.slice(nul + 1); answer(JSON.parse(m)) }
}).on('end', () => process.exit(0))
