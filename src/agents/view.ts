// What the page knows of an agent's names, groups and description: pure, no files, so the dashboard's bundle and the server
// share one rule. An agent has an ID (its file, never changed), a username (what people @) and a display name (what they see).
//
//   BOT_NAME_RE.test(name)                       a name the daemon and the talk API take
//   labelOf(id, displayName)                     what a person sees for it
//   checkDisplayName(raw), checkDescription(raw) the Settings fields' checks
//   resolveBotFromList('helper', bots)           the agent an ID, name or username means

export { BOT_NAME_RE } from './name.ts'
export { checkDisplayName, DISPLAY_NAME_KEY, DISPLAY_NAME_MAX, type DisplayNameCheck, displayNameOf, labelOf, usernameFromName } from './display-name.ts'
export { type BotNames, resolveBotFromList } from './resolve.ts'
export { type BotGroup } from './groups-shape.ts'
export { checkDescription, DESCRIPTION_KEY, DESCRIPTION_MAX, type DescriptionCheck, descriptionOf } from './description.ts'
