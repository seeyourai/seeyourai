import { expect, test } from 'bun:test'
import { risksFrom } from '../src/lib/access/loopback-risks.ts'

test('what Tailscale says that lets others look like this machine', () => {
  const P = [4300, 4301]
  expect(risksFrom({ TUN: true }, { TCP: { '443': { HTTPS: true } } }, P)).toEqual([])
  expect(risksFrom({ TUN: false }, {}, P)).toEqual([expect.stringContaining('userspace')])
  expect(risksFrom({ TUN: true }, { TCP: { '9000': { TCPForward: '127.0.0.1:4300' } } }, P)).toEqual([expect.stringContaining('9000 to 4300')])
  expect(risksFrom({}, { Foreground: { x: { TCP: { '9000': { TCPForward: 'localhost:4301' } } } } }, P)).toHaveLength(1)
  expect(risksFrom({}, { TCP: { '22': { TCPForward: '127.0.0.1:22' } } }, P)).toEqual([])
  for (const odd of [null, undefined, 'x', [], { TCP: null }, { TCP: { a: null }, Foreground: [1] }]) expect(risksFrom(odd, odd, P)).toEqual([])
})
