// Pi, the small open-source coding agent (`pi`).

import { modelOf, withFlagValue } from '../../agent-settings/launch.ts'
import type { HarnessAdapter } from '../adapter.ts'
import { withModelFlag } from '../shared/model-choices.ts'
import { PI } from './about.ts'
import { applyPiEnv } from './program.ts'

export const pi: HarnessAdapter = {
  ...PI,
  env: applyPiEnv,
  model: {
    of: modelOf,
    with: (cmd, model) => (model ? withFlagValue(cmd, '--model', model) : withModelFlag(cmd, '--model', '')),
  },
}
