// Can the seeyourai in this folder type messages into a session? Asked of another checkout too: an agent may be pinned to one.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Where the code that types is, newest first. An older checkout has it in the second place. */
const TYPES = [['src', 'screen', 'inject.ts'], ['src', 'commands', 'inject.ts']]

export const typesMessages = (harnessDir: string): boolean => TYPES.some(p => existsSync(join(harnessDir, ...p)))
