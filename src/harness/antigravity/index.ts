// Google's Antigravity CLI (`agy`): its hooks take the messages and say whether it is busy.

import type { HarnessAdapter } from '../adapter.ts'
import { modelOf } from '../../agent-settings/launch.ts'
import { withModelFlag } from '../shared/model-choices.ts'
import { screenOf } from '../shared/screen.ts'
import { statusFrom } from '../shared/turn-state.ts'
import { ANTIGRAVITY } from './about.ts'
import { agyModels } from './models.ts'
import { trustAgyWorkspace } from './trust.ts'
import { agyTrustCheck } from './trust-check.ts'
import { applyAgyEnv, AGY_CHANNELS, AGY_SCREEN_SAYS, AGY_STATE, agyScreenOf } from './program.ts'

export const antigravity: HarnessAdapter = {
  ...ANTIGRAVITY,
  env: applyAgyEnv,
  channels: { names: AGY_CHANNELS, telegram: true },
  status: statusFrom(AGY_STATE),
  screen: screenOf(agyScreenOf, AGY_SCREEN_SAYS),
  folderTrust: {
    check: agyTrustCheck,
    grant: o => trustAgyWorkspace(o.userHome, o.dir),
  },
  models: { list: refresh => agyModels.get(refresh), fresh: false },
  job: {
    command: o => ({
      args: [o.bin, '--dangerously-skip-permissions', '--output-format', 'stream-json', ...(o.model ? ['--model', o.model] : []), `--print=${o.prompt}`],
      env: { ...o.env, AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
    }),
    copyEnv: { AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
  },
  model: { of: modelOf, with: (cmd, model) => withModelFlag(cmd, '--model', model) },
  effort: { of: () => ({ level: '', source: 'part of the model name' }) },
}
