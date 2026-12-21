// The running parts of instances: the service that starts, ticks and ends copies, its dashboard routes and its
// `seeyourai instance` command. Only the program that puts the pieces together imports this file (tests/layers.test.ts);
// everyone else uses index.ts.

import { createInstanceService } from './instances.ts'
import type { InstanceDeps } from './instance-types.ts'

export { createInstanceService } from './instances.ts'
export { instanceRoutes } from './instance-routes.ts'
export { runInstanceCli } from './instance-cli.ts'

/** The copies of this home's agents, as the commands that only look or ask use them. The daemon builds its own, with its jobs and its clock. */
export const instancesAt = (home: string, o: Omit<InstanceDeps, 'home'> = {}) => createInstanceService({ ...o, home })
