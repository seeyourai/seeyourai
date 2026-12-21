// The starting points an agent is made from (`seeyourai agent new --template <name>`): each adds a section to its AGENTS.md and
// may add starter files. Pure data, for the New agent page too.
//
//   templateList()                    the names and one-line descriptions
//   findTemplate('right-hand')        one, or why there is none

export {
  type BotTemplate, findTemplate, FIRST_AGENT_NAME, FIRST_AGENT_PURPOSE, madeFromTemplate, RESUME_REMINDER, TEMPLATE_MEMORY_FILES, templateList,
} from './templates.ts'
