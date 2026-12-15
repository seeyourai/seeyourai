// Who may message which agent. Ours, not OpenClaw's: the plugin asks the host for an
// access decision, and this file gives it. Nothing is allowed unless a rule says so.
//
// config.agents = {
//   helperbot: { allowFrom: ['users/111'], spaces: ['spaces/AAAA'], requireMention: true },
// }
// A direct message is allowed when its sender is in some agent's allowFrom. A message in
// a group space is allowed when the space is in that agent's `spaces` AND the sender is in
// its allowFrom; by default the app must also be @-mentioned there. The first matching
// agent (in config order) gets the message.

// How each channel's ids look. `groupsKey` is the rule field that lists group chats.
export const SCHEMES = {
  googlechat: {
    prefix: /^(googlechat|google-chat|gchat):/i,
    user: /^users\/[^/\s@]+$/,
    userHint: 'a stable user id like users/123456789 (emails can change, so they are not accepted)',
    groupsKey: 'spaces',
    group: /^spaces\/[^/\s]+$/,
    groupHint: 'look like spaces/AAAA',
  },
  telegram: {
    prefix: /^(telegram|tg):/i,
    user: /^[1-9][0-9]{0,15}$/,
    userHint: 'a numeric Telegram user id like 123456789 (usernames can change, so they are not accepted)',
    groupsKey: 'groups',
    group: /^-[1-9][0-9]{0,15}$/,
    groupHint: 'be a numeric group chat id like -1001234567890',
  },
}

export function normalizeId(raw, scheme = SCHEMES.googlechat) {
  return String(raw ?? '').trim().replace(scheme.prefix, '')
}

/** Check and normalise config.agents. Throws on anything unsafe. */
export function loadAgentRules(agents, scheme = SCHEMES.googlechat) {
  if (!agents || typeof agents !== 'object' || Array.isArray(agents)) throw new Error('config.agents must be an object of agent name -> rule')
  const rules = []
  for (const [name, rule] of Object.entries(agents)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) throw new Error(`config.agents: "${name}" is not an agent name`)
    const norm = id => normalizeId(id, scheme)
    const allowFrom = (rule?.allowFrom ?? []).map(norm).filter(Boolean)
    const spaces = (rule?.[scheme.groupsKey] ?? []).map(norm).filter(Boolean)
    for (const id of allowFrom) {
      if (id === '*') throw new Error(`config.agents.${name}.allowFrom: "*" is not allowed; list each user id`)
      if (!scheme.user.test(id)) throw new Error(`config.agents.${name}.allowFrom: "${id}" must be ${scheme.userHint}`)
    }
    for (const id of spaces) {
      if (!scheme.group.test(id)) throw new Error(`config.agents.${name}.${scheme.groupsKey}: "${id}" must ${scheme.groupHint}`)
    }
    rules.push({ agent: name, allowFrom: new Set(allowFrom), spaces: new Set(spaces), requireMention: rule?.requireMention !== false, scheme })
  }
  return rules
}

/** The rule that admits this message, or null. Pure. */
export function matchRule(rules, { senderId, spaceId, isGroup }) {
  const scheme = rules[0]?.scheme ?? SCHEMES.googlechat
  const sender = normalizeId(senderId, scheme)
  const space = normalizeId(spaceId, scheme)
  if (!sender) return null
  for (const r of rules) {
    if (!r.allowFrom.has(sender)) continue
    if (isGroup && !r.spaces.has(space)) continue
    return r
  }
  return null
}

/**
 * The plugin's access question, answered from our rules. Takes the parameters OpenClaw's
 * plugin passes to `channel.inbound.ingress.createResolver(...).message(...)` and returns
 * the fields the plugin reads from the answer.
 */
export function decideAccess(rules, params) {
  const isGroup = params?.conversation?.kind !== 'direct'
  const senderId = params?.subject?.stableId
  const rule = matchRule(rules, { senderId, spaceId: params?.conversation?.id, isGroup })
  const allowed = rule !== null
  const wasMentioned = params?.mentionFacts?.wasMentioned === true
  const skipForMention = isGroup && allowed && rule.requireMention && !wasMentioned
  const effective = allowed ? [normalizeId(senderId, rule.scheme)] : []
  return {
    agentId: rule?.agent,
    senderAccess: {
      decision: allowed ? 'allow' : 'block',
      reasonCode: allowed ? 'allowed' : 'not_allowlisted',
      effectiveAllowFrom: effective,
      effectiveGroupAllowFrom: isGroup ? effective : [],
    },
    commandAccess: { requested: false, authorized: false },
    routeAccess: {},
    activationAccess: { ran: isGroup, shouldSkip: skipForMention, effectiveWasMentioned: isGroup ? wasMentioned : undefined },
    // The final decision, in the shape of OpenClaw's ChannelIngressDecision. No pairing:
    // a stranger is dropped, never sent a code.
    ingress: {
      admission: !allowed ? 'drop' : skipForMention ? 'skip' : 'dispatch',
      decision: allowed ? 'allow' : 'block',
      decisiveGateId: 'connectors-host-rules',
      reasonCode: allowed ? 'allowed' : 'not_allowlisted',
      graph: { gates: [] },
    },
  }
}

/**
 * The resolver a plugin gets from `channel.inbound.ingress.createResolver()`. Every kind of
 * question (a message, an event such as a reaction or button, a command) gets the same
 * answer from our rules. Commands are never authorized: OpenClaw's control commands are
 * not ours, and our agents get plain text.
 */
export function createAccessResolver(rules) {
  const answer = async params => decideAccess(rules, params)
  return {
    message: answer,
    event: answer,
    command: async params => {
      const out = decideAccess(rules, params)
      out.commandAccess = { requested: true, authorized: false, shouldBlockControlCommand: false, reasonCode: 'command_unauthorized' }
      return out
    },
  }
}
