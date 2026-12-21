// Mail's own screens, commands and regular checks. Only the program that puts the pieces together uses this file:
// the command line, the clock (tick) and the dashboard's routes. Everything else uses ./index.ts.

export { formatDoctor, mailDoctor } from './doctor.ts'
export { mailOwnershipCheck } from './ownership-check.ts'
export { mailRoutes } from './routes.ts'
export { gatherMail, isRegisteredSender, mailLog, mailParticipantExists, readInbox, readOutbound, resolveMailDir, routeMessage } from './store.ts'
export { formatMailSetup, mailSetup } from './setup.ts'
export { typedMailNotice } from './typed-notice.ts'
