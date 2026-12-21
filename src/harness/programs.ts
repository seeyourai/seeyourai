// Every AI program seeyourai can run, by its kind.

import type { HarnessKind } from '../lib/core/harness-kinds.ts'
import type { HarnessAdapter } from './adapter.ts'
import { antigravity } from './antigravity/index.ts'
import { claudeCode } from './claude-code/index.ts'
import { claudeSdk } from './claude-sdk/index.ts'
import { codex } from './codex/index.ts'
import { grok } from './grok/index.ts'
import { pi } from './pi/index.ts'

export const PROGRAMS: Record<HarnessKind, HarnessAdapter> = { 'claude-code': claudeCode, 'claude-agent-sdk': claudeSdk, antigravity, grok, codex, pi }
