// Every migration, in the order it runs. To add one: a file `NNN-name.ts` here, then one line below.
import type { Migration } from '../lib/core/migrations.ts'
import { recordBrainVersion } from './001-record-brain-version.ts'
import { botIds } from './002-bot-ids.ts'
import { agentsFolder } from './003-agents-folder.ts'
import { mailTrustedComputers } from './004-mail-trusted-computers.ts'
import { cardUsageBackfill } from './005-card-usage-backfill.ts'
import { hostFolder } from './006-host-folder.ts'
import { applyWaitingLearning } from './007-apply-waiting-learning.ts'

export const MIGRATIONS: readonly Migration[] = [recordBrainVersion, botIds, agentsFolder, mailTrustedComputers, cardUsageBackfill, hostFolder, applyWaitingLearning]
