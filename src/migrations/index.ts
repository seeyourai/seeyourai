// Every migration, in the order it runs. To add one: a file `NNN-name.ts` here, then one line below.
import type { Migration } from '../lib/core/migrations.ts'
import { recordBrainVersion } from './001-record-brain-version.ts'

export const MIGRATIONS: readonly Migration[] = [recordBrainVersion]
