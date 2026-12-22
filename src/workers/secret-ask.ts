// Questions and answers that touch a secret. A question is HELD for the owner only when one sentence asks to be handed a
// secret's value ("what is the staging password?"). Everything else goes to the agent, even when it talks about tokens,
// keys or sign-in. The rule is small on purpose: a longer word list holds more real questions and catches no more asks.
// What stops a secret is the check on what is SENT to a job or clone (lib/core/secret-text.ts answerHoldsSecret): its starting text
// and every later message pass it, except what a person types signed in. The contents of files are not checked.

import { secretKinds } from '../lib/core/mask-secrets.ts'

export { answerHoldsSecret, SECRET_NOT_SENT, SecretTextError } from '../lib/core/secret-text.ts'

const SECRET = String.raw`(?:passwords?|passphrases?|passcodes?|pin (?:code|number)|(?:api|secret|private|ssh|access)[ _-]?keys?(?! for the (?:menu|page|form|buttons?)\b)|(?:your|access|auth|api|bot|bearer|deploy|github|gitlab|npm|registry)[ _-]tokens?|your (?!design|colou?r)[\w-]+ token|(?:client|webhook|signing) secret|(?:user ?names?|logins?|e-?mail(?: address)?) (?:and|&) passwords?|credentials|login details|(?:one-time|verification|2fa|login) codes?|(?:recovery|seed) phrase)`
/** A sentence that does not end in "?": a bare order that does ("Send the token in the header?") asks about a step. */
const NO_QUESTION = String.raw`^(?!.*\?[^\w?]*$)`
/** Someone asking to be given something. "get me" and the like count only as an order or a request: "Does the call get me a token?" is about the call. */
const REQUEST = String.raw`(?:what(?:['’]?s| is| are)(?! an? )|(?:give|send|tell|show|paste) (?:me|us)|(?:^|please |kindly |you |and |then |just )(?:(?:hand|get) (?:me|us)|(?:provide|supply) (?:me|us) with)|(?:${NO_QUESTION}|please |kindly |(?:can|could|would|will) you )(?:give|provide|supply|share|send|paste)(?: with me)?|(?:can|could|may) i (?:please )?(?:have|get)|(?<!\b(?:do|if|that|when|whether|say|says|think|should|will|would|might|may|until|unless|because) )i(?:['’]ll| will)? need)`
/** Up to five words between the two ("the staging database admin"), none of which starts another phrase ("the name OF the"). */
const BETWEEN = String.raw`(?: (?:the )?value of)?(?: (?!(?:of|to|if|whether|when|how|which|why|for|about|with|without|no|not|and|or|that|is|are|in|on|from|by|as|using)\b)[\w'’-]+){0,5}? `
/** The secret is the thing asked for, not the start of a longer name ("API key label", "credentials.json", "password-reset page"). */
const ENDS = String.raw`(?=$|[^\w\s.'’-]|\.(?!\w)| (?:to(?! be\b)|for(?!\W*$| in\b)|of|on|in|at|with|that|and|or|so|you|here|please|now|again|from you|(?:is|below)(?=\W*$))(?!\w))`
/** Asked for only when the sentence ends right after it, or goes on in one of a few ways: these words also name ordinary things. */
const NARROW = String.raw`(?:otp|(?:\d+|four|six|eight)[ -]digit (?:codes?|password)|codes?(?= (?:from|on|sent to) your (?:phone|e-?mail|inbox|authenticator|authenticator app|app|messages)(?=\W*$|[,.]| so | to )))`
const STOP = String.raw`(?=\W*$|,? (?:please|here|below|now|again)\b| so (?:i|we|that|the)\b| for (?:the|your|this|my)\b| (?:from|on|sent to) your\b| to (?:call|connect|continue|deploy|finish|go on|log in|proceed|publish|push|run|sign in|test|unlock|upload)\b)`
/** Up to three words after "the" or "your", with no second one ("the text above THE password"). */
const NAMED = String.raw`(?: (?!(?:the|an?|your|of|to|if|for|about|with|without|no|not|and|or|that|is|are|in|on|from|by|as)\b)[\w'’-]+){0,3}? `
/** "What password should I use for staging?" A choice between two, or a value made up for a test or the docs, is no ask. */
const MADE_UP = String.raw`(?:or|fixtures?|examples?|docs|mocks?|fake|placeholders?|dummy|samples?|unit|tests|test (?:files?|cases?|suite))\b`
const WHICH = String.raw`(?:(?:what|which)(?: (?!${MADE_UP}|(?:of|to|if|for|about|with|is|are|in|on|and)\b)[\w'’-]+){0,4}? ${SECRET}|what (?:secret|token)(?= \w+ \w+ use\W*$)) (?:should|do|shall|can|must) (?:i|we) use(?: (?:for|in|on|to|at|with|here|now)(?: (?!${MADE_UP})[\w'’./-]+){0,8})?\W*$`
/** Words after an ask that say what for: "for the staging site". */
const FOR_WHAT = String.raw`(?: for(?! (?:in|each|every|all|an?|this|that|when|if)\b)(?: [\w'’.-]*\w){1,5})`
const ASK = new RegExp([
  String.raw`\b${REQUEST}${BETWEEN}(?:${SECRET}${ENDS}|${NARROW}${STOP})`,
  String.raw`\b${REQUEST} (?:the|your)(?: value of the)? (?:secret|token)(?: value)?(?:,? please| here| now)?\W*$`,
  String.raw`^(?:and |the |your )*(?:${SECRET}|otp)(?: please)?\?`,
  String.raw`(?<!\b(?:do|does|if|that|when|whether|say|says|think|should|would|will|might|may|until|unless|because|where|which|what|why|how) )\bwe need (?:the|your)${NAMED}(?:${SECRET}|${NARROW}|(?<=the |your )(?:secret|token))${STOP}`,
  String.raw`\b${WHICH}`,
  String.raw`\b${REQUEST} (?:the|your) (?:login|token)${FOR_WHAT}\W*$`,
  String.raw`\bdo you have (?:the|your)(?:${NAMED}| )${SECRET}${FOR_WHAT}?\W*$`,
  String.raw`(?:${NO_QUESTION}|(?<!\b(?:say|says|read|reads|show|shows) )\b(?:please|kindly) |\b(?:can|could|would|will) you (?:please )?)(?:(?:reply|respond|answer)(?: to (?:me|this))? with|enter|type(?: in)?|input|fill in)(?: (?:the|your))?${NAMED}(?:${SECRET}|${NARROW}|(?<=the |your )(?:secret|token))${STOP}`,
].join('|'))

/** Phrases that look like a request and are about the design: a thing that must sit in some place, what a page shows, how a list is sorted. */
const PLACE = String.raw`(?:headers?|config(?:uration)?|files?|pages?|forms?|tables?|url|body|query|settings|logs?|code|response|env(?:ironment)?)`
const DESIGN = new RegExp([
  String.raw`\b(?:i need|(?:can|could|may) i have)(?=[^,;.?!]{0,80} (?:in|on)(?: (?:the|an?|our|its))?(?: [\w-]+)? ${PLACE}\b)`,
  String.raw`\b(?:does|do|did|should|will) (?:the|this|that|it|they)(?: [\w'’-]+){0,4}? (?:show|give|tell|send) (?:me|us)\b`,
  String.raw`\bwhat are(?=[^,;.?!]{0,80} (?:in|on) the [\w-]+ (?:sorted|ordered|grouped|named|used|called|for)\b)`,
].join('|'), 'g')

/** Words a question quotes are not its own: a quoted phrase becomes one word. Each class leaves out its own opening mark, so a long text stays quick. */
const QUOTED = /"[^"\n]*"|“[^“”\n]*”|(?<!\w)['‘](?:[^'‘’\n]|(?<=\w)['’](?=\w))*['’](?!\w)/g

/** Does this question ask to be handed a secret's value? Then only the owner answers it. */
export function asksForSecret(text: string): boolean {
  return text
    .replace(QUOTED, q => (/\s/.test(q) ? 'quote' : q))
    .replace(/\b[A-Z][A-Z0-9_]*_(?:TOKEN|KEY|SECRET|PASSWORD|PIN)\b|\bPIN\b/g, 'password') // XY_TOKEN; a lower-case "pin" is a version or a map pin
    .replace(/[`*]/g, '')
    .split(/(?<=[.?!])\s+|\n+/)
    .some(s => ASK.test(s.trim().replace(/\s+/g, ' ').toLowerCase().replace(DESIGN, 'x')))
}

const MENTION = /\b(?:passwords?|passwd|passphrases?|passcodes?|pin|(?:api|access|secret|private|ssh)[ _-]?keys?|\w*tokens?|\w*secrets?|credentials?|log[ -]?ins?|sign[ -]?in|2fa|otp|one[- ]time code|bearer|cookies?)\b|_KEY\b/i

/** The line a question's mail to the agent ends with when it mentions a secret without asking for one; else none. */
export const secretReminder = (question: string): string[] =>
  MENTION.test(question) || secretKinds(question).length ? ['It mentions something secret. Never put a password, key, token or code in your answer.'] : []
