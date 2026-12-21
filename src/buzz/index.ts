// Talking to agents from the owner's chat app: turning an agent on or off there, and what state that is in.
// ./app.ts has its command and the bridge process (tests/layers.test.ts).

export { type BuzzChange, type BuzzDeps, BuzzError, buzzForNewAgent, buzzStatus, retryRestart, setBuzz } from './apply.ts'
