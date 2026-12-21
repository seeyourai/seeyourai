// Skills: how-to folders (SKILL.md) an agent loads. Three kinds: built-in, the library in the brain (switched on per agent), and its own.
//
//   const library = skillLibrary(home)
//   await library.list()                              every skill in the brain's library
//   library.on(agentEnv)                              the ones an agent has switched on
//   await skillSourcesForBot('helperbot', { ... })    everything it will load, and where each one comes from
//
// Words for the dashboard are ./view.ts; the command, the routes and the counting of uses are ./app.ts.

export { skillLibrary, type SkillLibrary } from './library.ts'
export { skillSourcesForBot } from './sources.ts'
