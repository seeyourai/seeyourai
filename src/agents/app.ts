// The running parts of src/agents: its dashboard routes, the fleet page's data, and the `bot info|status` and `fleet` commands.

export { botGroupsRoutes } from './groups-routes.ts'
export { botLeadRoutes } from './lead-routes.ts'
export { botNameRoutes } from './name-routes.ts'
export { fleetRequestRoutes } from './fleet-routes.ts'
export { gatherBriefs, gatherFleet } from './fleet.ts'
export {
  answerRequest, applyChange, askerOf, decideChange, describeChange, type FleetAction, FleetError, type FleetRequest, fleetChangeEvents, listRequests,
  type Restarter,
} from './fleet-change.ts'
export { infoReport } from './info.ts'
export { collectBotStatus, formatFleetStatus } from './status.ts'
