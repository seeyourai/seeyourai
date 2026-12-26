// The portal: a page elsewhere that shows this computer is alive. Off until the owner pairs one. It only sends, never listens, and sends
// counts, not names, unless the owner shares them. The registry is the older kind of the same thing.
//
//   describePortal(await readPortalState(home), ...)      what a person reads about it
//   describeRegistry(...)                                 the same for the registry
//
// Pairing, leaving and the daemon's check-ins are in ./app.ts.

export { describePortal, readPortalState, readPrivateKey } from './checkin.ts'
export { describeRegistry, readRecord, readRegistryConfig, readShare, REGISTRY_DASHBOARD_URL_KEY } from './registry.ts'
