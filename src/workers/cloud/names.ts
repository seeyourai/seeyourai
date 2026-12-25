// This computer's and its workers' names, which no text for a cloud session may hold (text.ts).

import { hostname } from 'node:os'
import { loadWorkers } from '../worker-tokens.ts'

export const ourNames = async (authFolder: string): Promise<string[]> =>
  [hostname().replace(/\..*$/, ''), ...(await loadWorkers(authFolder).catch(() => ({ workers: [] }))).workers.map(w => w.name)]
