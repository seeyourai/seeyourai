// The browser's running parts, for the command line, the daemon and the dashboard's routes.

export { type AgentBrowserManager, type AgentBrowserManagerOpts, createAgentBrowserManager } from './agent-browser.ts'
export type { CdpConnector } from './cdp-screencast.ts'
export { type BrowserHub, type BrowserSocketData, createBrowserHub, matchBrowserWs } from './hub.ts'
export { dropNote, loadPins, recordNote } from './notes-store.ts'
export { browserRoutes } from './routes.ts'
