// The Claude Agent SDK with the agent's own API key: seeyourai's runner is the program, and says what it is doing in its status file.

import { modelOf, withFlagValue } from '../../agent-settings/launch.ts'
import type { HarnessAdapter } from '../adapter.ts'
import { CLAUDE_MODEL_LIST, withModelFlag } from '../shared/model-choices.ts'
import { readState } from '../shared/turn-state.ts'
import { CLAUDE_AGENT_SDK } from './about.ts'
import { applySdkEnv, parseSdkStatus, SDK_CHANNELS, SDK_GENERATION, SDK_MODEL_KEY, SDK_STATUS, sdkWorking } from './program.ts'

export const claudeSdk: HarnessAdapter = {
  ...CLAUDE_AGENT_SDK,
  env: applySdkEnv,
  channels: { names: SDK_CHANNELS, telegram: false },
  status(stateDir, now = Date.now()) {
    const st = parseSdkStatus(readState(stateDir, SDK_STATUS))
    const g = Number((readState(stateDir, SDK_GENERATION) ?? '').trim())
    return { working: sdkWorking(st, Number.isFinite(g) && g > 0 ? g : null, now) === true, ...(st?.model ? { model: st.model, at: st.heartbeat } : {}) }
  },
  // Its launch command is the Claude Code one, kept for the switch back.
  models: { list: async () => CLAUDE_MODEL_LIST, fresh: false },
  model: {
    setting: SDK_MODEL_KEY,
    of: modelOf,
    with: (cmd, model) => (model ? withFlagValue(cmd, '--model', model) : withModelFlag(cmd, '--model', '')),
  },
}
