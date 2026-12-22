// Making an agent: check the request, say what would be made, make it. The one way behind `seeyourai agent new`, the
// dashboard's New agent page and the Steward's own making: its declaration, its folder with AGENTS.md from a template, its
// shortcut and login service, and (on Ollama) a model that can run it.
//
//   const plan = await planBot(request, deps)       what would be made, or the fields that are wrong; nothing written
//   const made = await createBot(request, deps)     makes it (throws NewBotError with the field at fault)
//   nameError('helper')                             why a name is not one, or null
//   await addOllamaBot(name, opts, deps)            an agent on a local model that works on its first run
//
// Other doors: ./view.ts the templates (pure, for the page). `seeyourai provision` (one locked-down agent per app user) is in ./app.ts.

export {
  CONSENT, consentKeyOf, createBot, type CreatedBot, isNewAgentProgram, nameError, NEW_AGENT_PROGRAMS, type NewBotDeps, NewBotError, type NewBotField,
  type NewBotRequest, NOT_SIGNED_IN_YET, planBot, runsOnOf, type Where, cloneQuietly, repoError,
} from './make.ts'
export { addOllamaBot, chooseModel, chooseReplies } from './ollama.ts'
