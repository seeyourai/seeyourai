// xAI's Grok Build (`grok`): its hooks take the messages and say whether it is busy.

import type { HarnessAdapter } from '../adapter.ts'
import { shortModelOf } from '../shared/model-choices.ts'
import { grokModels, withGrokModel } from './models.ts'
import { screenOf } from '../shared/screen.ts'
import { statusFrom } from '../shared/turn-state.ts'
import { GROK } from './about.ts'
import { writeTrustGrant } from '../trust-grant.ts'
import { applyGrokEnv, COMPAT_ENV, grokJobEnv, GROK_CHANNELS, GROK_SCREEN_SAYS, GROK_STATE, grokScreenOf } from './program.ts'

export const grok: HarnessAdapter = {
  ...GROK,
  env: applyGrokEnv,
  channels: { names: GROK_CHANNELS, telegram: true },
  status: statusFrom(GROK_STATE),
  screen: screenOf(grokScreenOf, GROK_SCREEN_SAYS),
  folderTrust: {
    // It keeps no trust file seeyourai can write: it asks at its first start, and the owner's grant answers it there (../trust-grant.ts).
    check: () => ({ key: 'trust', level: 'warn', text: 'Grok Build will ask whether to trust this folder on its first start.', fix: "Answer it in the agent's terminal." }),
    grant: async o => { writeTrustGrant(o.stateDir, o.dir, 'grok', o.now) },
  },
  models: { list: refresh => grokModels.get(refresh), fresh: false },
  job: {
    command(o) {
      if (!o.home) throw new Error('A Grok job needs its own Grok home and sandbox profile')
      return {
        args: [o.bin, '--always-approve', '--sandbox', o.home.profile, '--no-alt-screen', '--output-format', 'stream-json', '--no-memory', '--disable-web-search', ...(o.model ? ['-m', o.model] : []), `--single=${o.prompt}`],
        env: grokJobEnv(o.env, o.home.home),
      }
    },
    // Grok imports Claude's skills, hooks and plugins unless told not to, and the Telegram plugin is one.
    copyEnv: { ...Object.fromEntries(COMPAT_ENV.map(n => [n, '0'])), GROK_TELEMETRY_ENABLED: 'false', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', GROK_DISABLE_AUTOUPDATER: '1' },
  },
  model: { of: shortModelOf, with: withGrokModel },
  effort: { of: () => ({ level: '', source: 'grok chooses its own' }) },
}
