// The update command's parts and the dashboard's update routes, for the program that puts the pieces together.

export { migrateAfterUpdate } from './after.ts'
export { bunInstall, checkNewCode, updateVendored } from './apply.ts'
export { runBinaryUpdate } from './binary.ts'
export { launchedHow } from './job.ts'
export { describeAppOffer, offerCheckoutApp, offerReleaseApp, runAppFetch } from './phone-app.ts'
export { updateRoutes, type UpdateRouteDeps } from './routes.ts'
export { RUN_ID_RE, SHA_RE } from './state.ts'
export { runUpdate } from './update.ts'
