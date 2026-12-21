// Claude Code: channels are in its launch command, and it says what it is doing on its screen and in its transcript.

import { withFlagValue, modelOf } from '../../agent-settings/launch.ts'
import type { HarnessAdapter } from '../adapter.ts'
import { CLAUDE_MODEL_LIST, withModelFlag } from '../shared/model-choices.ts'
import { CLAUDE_CODE } from './about.ts'

export const claudeCode: HarnessAdapter = {
  ...CLAUDE_CODE,
  env: () => {},
  models: { list: async () => CLAUDE_MODEL_LIST, fresh: false },
  model: {
    of: modelOf,
    with: (cmd, model) => (model ? withFlagValue(cmd, '--model', model) : withModelFlag(cmd, '--model', '')),
  },
}
