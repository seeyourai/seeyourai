// The address that opens one proposed change on the Brain page's "Waiting for you": printed by `seeyourai learn`, linked in the
// chat (ui/chat-links.ts) and read by the page (ui/brain/place.ts). Pure.

/** A bare path, which the dashboard's chat opens. The same as placeHref of that place. */
export const proposalHref = (agent: string, id: string): string => `/brain?${new URLSearchParams({ view: 'waiting', agent, pick: id })}`

/** A regex source for exactly such a path, and no other address of the Brain page. */
export const PROPOSAL_PATH = String.raw`\/brain\?view=waiting&agent=(?:[\w.*-]|%[a-f0-9]{2}){1,200}&pick=c-[a-f0-9]{8}`
