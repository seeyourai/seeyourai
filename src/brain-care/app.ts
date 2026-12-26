// Brain care's running parts, for the program that puts the pieces together.

// Checks: the brain check of an agent, its Checks page, the doctor, and the self-test of the package a job gets.
export { agentChecks, builtInSkills, formatFindings } from './checks.ts'
export { checksRoutes } from './checks-routes.ts'
export { memoryInboxChecks, sameTogether } from './inbox-doctor.ts'
export { runPackageCheck } from './package-check.ts'
export { memoryReachLine } from './package-checks.ts'
export { formatStaleLinks, staleRuntimeLinks } from './skill-links.ts'
// The change queue and `/learn`.
export { runBrainCli } from './changes-cli.ts'
export { brainChangeRoutes } from './changes-routes.ts'
export { runLearnCli } from './learn-cli.ts'
// Did the owner ask this agent for it (for what an agent may do on their words).
export { type Asked, askedByOwner } from './owner-asked.ts'
// Dreaming.
export { dreamRead, formatDreamRead } from './dream-extract.ts'
export { formatDreamPlan, gatherDreamPlan } from './dream-plan.ts'
export { dreamCaps } from './dream-read.ts'
// Claude Code's own notes, reviewed.
export { memoryInboxCheck } from './inbox-check.ts'
export { runMemoryInboxCli } from './inbox-cli.ts'
// Where the brain folder is.
export { BrainFolderError, describeBrainFolder, setBrainFolder, withoutAgents } from './folder.ts'
export { brainFolderRoutes } from './folder-routes.ts'
