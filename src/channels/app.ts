// Channels, for the program that puts the pieces together: the dashboard's /api/channels-check route and the check itself,
// which starts a throwaway Claude Code. Everything else is in ./index.ts.

export { channelsCheckRoute } from './routes.ts'
export { checkChannels, type ProbeDeps } from './probe.ts'
export { afterUpdateText, checkText } from './check.ts'
