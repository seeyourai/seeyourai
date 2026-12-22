// Exposure: one read-only report of what each agent on this computer can reach, and what its owner would lose if the computer died.
// It names settings and places, never the value of a secret.
//
//   const report = await collectExposure({ ... })
//   exposureText(report)          the same, to read in a terminal
//
// The report's shape is in ./view.ts (no files, for the page); its route and the Steward's weekly look at it are in ./app.ts.

export { collectExposure, exposureText } from './report.ts'
