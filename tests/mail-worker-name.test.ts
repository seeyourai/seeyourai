// Mail to a computer by the name it has as a worker, which often differs from its name on the network; and to a Steward, which
// has no mail (src/mail/store.ts). Invented names, no network.
import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { messageBotRemote, peerCalled } from '../src/mail/store.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { mkdtemp } from './tmp.ts'

const peer = (name: string, nodeId: string, reachable = true) => ({ name, hostname: `${name}.lan`, ip: '192.0.2.7', nodeId, reachable })

test('a computer is found by its network name, and by the name it has as a worker', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-mail-name-'))
  const inv = await createInvite(authDir(home), 'demo-mac')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(authDir(home), inv.token, { nodeId: 'n1', publicKey: newWorkerKeys().publicKey })
  if (!got.ok) throw new Error(got.error)
  const peers = [peer('demo-linux', 'n2'), peer('example-laptop', 'n1')]
  const called = async (host: string, list = peers) => (await peerCalled(list, host, home))?.nodeId
  expect([await called('example-laptop'), await called('example-laptop.lan'), await called('demo-mac'), await called('demo-linux')]).toEqual(['n1', 'n1', 'n1', 'n2'])
  // The network name wins, a computer that does not answer is not found, and neither is a name nobody has.
  expect(await called('demo-mac', [...peers, peer('demo-mac', 'n3')])).toBe('n3')
  expect(await called('demo-mac', [peer('example-laptop', 'n1', false)])).toBeUndefined()
  expect(await called('nowhere')).toBeUndefined()
  expect(await peerCalled(peers, 'demo-mac', await mkdtemp(join(tmpdir(), 'syai-mail-none-')))).toBeUndefined()
})

test('mail to a Steward on another computer says who can talk to it, and sends nothing', async () => {
  for (const to of ['steward', 'maintainer', 'Steward']) {
    await expect(messageBotRemote('demo-mac', to, 'hello')).rejects.toThrow('a Steward has no mail: only the owner talks to it, in the dashboard (Computers, then demo-mac)')
  }
})
