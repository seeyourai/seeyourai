// Voice's own routes, command and setup. Only the program that puts the pieces together uses this file: the dashboard's routes, the
// daemon, the command line and the machine check. Everything else uses ./index.ts.

export { speechSetup, speechStatus, type SpeechCliDeps } from './cli.ts'
export { botNames, dashboardSpeech, voiceRoutes } from './routes.ts'
export { speechRoutes } from './speech-routes.ts'
export { lastOutcome, mb, onlyOnThisPath, speechPlan, type SpeechDeps, type SpeechSetup } from './speech-setup.ts'
