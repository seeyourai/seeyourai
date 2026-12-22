// A help for Node programs in a repo's check (check-phase.ts), NOT a wall: the sandbox is the wall, and refuses what this misses.
//
// Many tools ask for "any free port" (port 0), wrangler and its workerd among them. The system would answer with a port outside
// the check's own, which the sandbox refuses. So every Node process of a check loads this file first (NODE_OPTIONS --require):
//   - listen on port 0 takes one of the check's spare ports instead;
//   - listen with no address means 127.0.0.1 (Node's own default is every address, which would end the check);
//   - a `workerd` it starts gets a spare port for each argument that ends in ":0".
// The processes share the spare ports through folders: `<claims>/<port>` is taken, `<claims>/<port>.free` was given back. A port
// given back is used again only when no fresh one is left (a tool may close a port and mean to open it again itself).

/** Where the shim finds the spare ports and its folder of claims. */
export const SHIM_ENV = { ports: 'CHECK_SPARE_PORTS', claims: 'CHECK_PORT_CLAIMS' } as const

export const CHECK_SHIM = `'use strict'
const fs = require('fs'), net = require('net'), cp = require('child_process'), path = require('path')
const spare = (process.env.${SHIM_ENV.ports} || '').split(' ').filter(Boolean)
const claims = process.env.${SHIM_ENV.claims}
if (spare.length && claims) {
  const did = (f, name) => { try { f(path.join(claims, name)); return true } catch { return false } }
  const claim = () => {
    for (const p of spare) if (did(fs.mkdirSync, p)) return Number(p)
    for (const p of spare) if (did(fs.rmdirSync, p + '.free')) return Number(p)
    throw new Error('this check has no port left: all ' + spare.length + ' spare ports are in use')
  }
  const giveBack = p => did(fs.mkdirSync, p + '.free')
  const HERE = '127.0.0.1'
  const listen = net.Server.prototype.listen
  net.Server.prototype.listen = function (...a) {
    let got
    const port = v => (v === 0 || v === '0' || v === undefined || v === null) ? (got = claim()) : v
    const first = a[0]
    if (a.length === 0 || typeof first === 'function') a.unshift(port(0), HERE)
    else if (first && typeof first === 'object') {
      const other = first.path !== undefined || first.fd !== undefined || first._handle || first.handle
      if (!other && first.port !== undefined) a[0] = { ...first, port: port(first.port), host: first.host || HERE }
    } else if (first === undefined || first === null || /^[0-9]+$/.test(String(first))) {
      a[0] = port(first)
      if (typeof a[1] !== 'string') a.splice(1, a[1] === undefined && a.length > 1 ? 1 : 0, HERE)
    }
    if (got !== undefined) this.once('close', () => giveBack(got))
    return listen.apply(this, a)
  }
  const start = cp.ChildProcess.prototype.spawn
  cp.ChildProcess.prototype.spawn = function (o) {
    if (o && Array.isArray(o.args) && path.basename(String(o.file)) === 'workerd') {
      const mine = []
      o = { ...o, args: o.args.map((x, i) => {
        if (i === 0 || !/:0$/.test(x)) return x
        mine.push(claim())
        return x.slice(0, -1) + mine[mine.length - 1]
      }) }
      this.once('exit', () => mine.forEach(giveBack))
    }
    return start.call(this, o)
  }
}
`
