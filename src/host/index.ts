// The Steward: the one built-in agent of a computer, that looks after it (docs/STEWARD.md). In an agent's settings and in files on disk its
// role is still written `maintainer`, its first name. This door says which agent it is and what is fixed about it:
//
//   maintainerOf(home)?.name              the Steward's name here; null when there is none
//   isMaintainerBot(home, name)           is this agent the Steward?
//   isMaintainerEnv(env)                  the same, from the agent's own settings
//   maintainerCmdProblem(env, cmd)        why a launch command would loosen what is pinned, or null
//   hostClosedTo(ctx)                     is this caller one the Steward never answers (another computer, a person's device)?
//   hostDoor(req, url, ctx, home)         asked before every route and socket: the refusal when such a caller names it
//   rosterFor(ctx, home), hiddenFrom(...)  a list for that caller, without it
//   maintainerWriteGate(...)              may this caller put a line in the Steward's thread, or type into it?
//
// Other doors: ./view.ts its names and words (no files, for the page), ./folder.ts where its folder goes, ./proposals.ts the Yes/No
// cards it asks its owner with, ./raise.ts what it is asked to see to. Making it, its on/off switch and its routes are in ./app.ts.

export { hiddenFrom, hostClosedTo, hostDoor, rosterFor, MAINTAINER_NEEDS_SCOPE, MAINTAINER_ONLY_OWNER, maintainerWriteGate } from './gate.ts'
export {
  ACTS_KEY, actsOnItsOwn, BYPASS_BY_DASHBOARD, BYPASS_BY_KEY, HOST_STEPS, isMaintainerEnv, MAINTAINER_FIXED, maintainerPurpose, MAINTAINER_ROLE,
  maintainerCmdProblem, maintainerLaunchCmd, maintainerTemplate, maintainerWriteRefusal, reservedUsernameError, ROLE_KEY,
} from './role.ts'
export { replaceLegacyHostSteps } from './steps.ts'
export { addStewardSpellings } from './launch-file.ts'
export { isMaintainerBot, maintainerOf, readMaintainerRecord } from './store.ts'
