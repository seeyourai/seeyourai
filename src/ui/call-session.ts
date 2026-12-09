// The route can choose an idle chat. Once Live opens, only the SDK can end or release that call.
import type { SdkState } from '../../packages/talk-sdk/src/browser/sdk.ts'

export function callThread(state: Pick<SdkState, 'live' | 'bot'>, chatBot: string | null) {
  return { bot: state.live.on ? state.bot : chatBot, inCall: state.live.on }
}
