// OpenAI's Codex CLI (`codex`): its hooks take the messages and say whether it is busy.

import type { HarnessAdapter } from '../adapter.ts'
import { shortModelOf } from '../shared/model-choices.ts'
import { codexEffortOf, codexModels, isCodexEffort, withCodexEffort, withCodexModel } from './models.ts'
import { screenOf } from '../shared/screen.ts'
import { statusFrom } from '../shared/turn-state.ts'
import { CODEX } from './about.ts'
import { codexTrustCheck } from './trust-check.ts'
import { applyCodexEnv, trustCodexWorkspace, CODEX_CHANNELS, CODEX_SCREEN_SAYS, CODEX_STATE, codexScreenOf } from './program.ts'

export const codex: HarnessAdapter = {
  ...CODEX,
  env: applyCodexEnv,
  channels: { names: CODEX_CHANNELS, telegram: true },
  status: statusFrom(CODEX_STATE),
  screen: screenOf(codexScreenOf, CODEX_SCREEN_SAYS),
  folderTrust: {
    check: codexTrustCheck,
    grant: o => trustCodexWorkspace(o.userHome, o.dir),
  },
  // Asked anew each time a switch or a new agent offers them, as before (docs/design/harness-interface.md).
  models: { list: refresh => codexModels.get(refresh), fresh: true },
  job: {
    command: o => ({ args: [o.bin, 'exec', '--dangerously-bypass-approvals-and-sandbox', '--json', ...(o.model ? ['-m', o.model] : []), '--', o.prompt], env: o.env }),
    copyEnv: {},
  },
  model: { of: shortModelOf, with: withCodexModel },
  effort: {
    of(cmd) {
      const level = codexEffortOf(cmd)
      return { level, source: level ? 'BOT_CMD' : 'Codex default' }
    },
    with: withCodexEffort,
    valid: isCodexEffort,
  },
}
