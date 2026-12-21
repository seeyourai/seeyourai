// Is a Claude Agent SDK agent ready? Read from its runner's status snapshot (harness/claude-sdk/program.ts),
// never from its pane and never with a prompt. A status from another launch, or with a stale
// heartbeat, is not believed. Started (the SDK said init and its channels connected) is told apart
// from a provider call that worked.

import type { Readiness } from '../../session/index.ts'
import { SDK_CHANNELS, sdkStatusCurrent, type SdkStatus } from './program.ts'

export function sdkReadiness(o: { bot: string; sessionUp: boolean; status: SdkStatus | undefined; generation: number | null; now: number }): Readiness {
  if (!o.sessionUp) return { state: 'stopped', detail: 'It is not running.' }
  const s = o.status
  if (!sdkStatusCurrent(s, o.generation, o.now)) return { state: 'starting', detail: 'Its Claude Agent SDK runner is starting.' }
  if (s.error && (s.state === 'failed' || s.errorKind === 'key' || s.errorKind === 'workspace' || s.errorKind === 'settings')) {
    const settings = s.errorKind === 'key' || s.errorKind === 'workspace'
    return {
      state: 'stuck',
      detail: s.error,
      fix: settings ? { text: 'Open its Settings → Claude Agent SDK, then restart it.', command: `seeyourai agent restart ${o.bot}` } : { text: 'Fix it, then restart it.', command: `seeyourai agent restart ${o.bot}` },
    }
  }
  if (!s.initialized) return { state: 'starting', detail: 'Its Claude Agent SDK session is starting.' }
  const down = SDK_CHANNELS.filter(c => s.channels[c] === 'failed')
  if (down.length) return { state: 'stuck', stuck: 'channels', detail: `Its ${down.join(' and ')} channel did not start.`, fix: { text: 'Restart it.', command: `seeyourai agent restart ${o.bot}` } }
  const waiting = SDK_CHANNELS.filter(c => s.channels[c] !== 'connected')
  if (waiting.length) return { state: 'starting', detail: `Its ${waiting.join(' and ')} channel is connecting.` }
  const calls = s.providerOk ? 'and Anthropic has answered' : 'no reply from Anthropic yet'
  const held = s.interrupted ? ` ${s.interrupted} failed or cut-off turn(s) are held and are not sent again by themselves (also after a key change); to send them: seeyourai agent config ${o.bot} sdk-retry` : ''
  return { state: 'ready', detail: `It is running on the Claude Agent SDK (${s.state === 'busy' ? 'busy' : 'idle'}, ${calls}).${held}` }
}
