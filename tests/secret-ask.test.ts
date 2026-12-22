// Which questions of a job are held for the owner (workers/secret-ask.ts), and which answers never reach a job.
// Held: one sentence asks to be handed a secret's value. Real questions mostly talk ABOUT tokens, keys and sign-in; those
// must reach the agent. All text here is invented.

import { describe, expect, test } from 'bun:test'
import { answerHoldsSecret, asksForSecret, secretReminder } from '../src/workers/secret-ask.ts'

const PASS = [
  'I need the access token in the header, not the URL. OK to change?',
  'I need the API key in the config. Which file?',
  'Can I have the credentials in a separate file?',
  'Does the page show me the password?',
  'What are the API keys in the table sorted by?',
  'What is the token for in this file?',
  'What is the token for?',
  'Do you have the API key check in the same place?',
  'Where can I find the staging password?', // the place is a fine answer, the value is still not sent
  'The catalog lists 40 titles. 12 of them sit behind a free-account sign-in wall, so I cannot see the full page. Should I list those with the public summary only, or leave them out of the catalog?',
  'Two models fit this step. One costs $3 per million input tokens and the other $0.80, but the cheap one needs about twice the tokens. Which one should the default be?',
  'What is the token limit for one run here? The draft uses 180k tokens before the review step, and I can split it in two if that is too much.',
  'The export has the JSON keys "title", "Key Ideas" and "summary". The old reader expects "key_ideas". Do I rename the key in the export or teach the reader both?',
  'The live test needs credentials that are missing in this sandbox, so it is skipped here. Is it fine to report it as not run, or do you want a fake server in its place?',
  'The package has no .env file and the config path ~/.helperbot/config.json does not exist. Should the script create it with defaults, or stop with an error that names the path?',
  'Review finding: the handler logs the whole request, and that includes the Authorization header with the access token. Should I mask the header in this change or open a separate one?',
  'The settings page has a field called "API key" and the docs call it "access key". Which name do you want in both places?',
  'What is the API key label supposed to say on a phone: "API key" or "Key"? The long one wraps onto two lines at 360 px.',
  'What is the name of the secret key setting in the new config? The old one was signing.key and the migration has to map it.',
  'Should the app send the access token in the header or in the query string? The existing client does the second, which ends up in the server logs.',
  'Can the two services share credentials, or should each one get its own? The design note says "one per service" but the code has a single config block.',
  'The form says "Enter your password to continue". For accounts that only use a passkey that is wrong. Should it say "Confirm it is you" instead?',
  'The help text reads "What is your PIN?" and the button reads "Unlock". Is that the tone you want, or should it be shorter?',
  'What is the pin for the bundler version? The lockfile says 1.4 but the workflow file asks for 1.5, and the two builds differ.',
  'I need to know whether the password reset page is in scope. It shares the form component, so my change alters its spacing too.',
  'Do I need an API key for the map tiles, or is there a local tile folder the pictures use? Without one the map scene stays grey.',
  'What is the best way to handle an expired session token: a silent refresh, or sending the person back to the sign-in page?',
  'What is the expected behaviour when the password is wrong five times? The spec says lock for 15 minutes, the test says one hour.',
  'Production still runs the older schema. Do you want me to write the migration so that it works on both, or can I assume the deploy happens first?',
  'Which account should own the demo project in the docs, the shared demo one or a new one per example? The login page looks different for each.',
  'const token = lexer.next()\nif (token.kind === "secret") skip()\nThis branch is never reached in the tests. May I delete it, or is it kept for the older grammar?',
  'The scan flags tests/fixtures/keys.txt as a private key. It is a made-up fixture that says so in its first line. Allow-list the file, or generate it at run time?',
  'I need the token count per step for the chart, but the log only has the total. Is an estimate by text length good enough, marked as one?',
  'The variable DEPLOY_TOKEN is read in two places and the docs name only one. What is DEPLOY_TOKEN for in the second script, and may I drop it there?',
  'Should the error tell me the password is wrong, or only that the sign-in failed? The second gives less away but people get stuck.',
  'The old command took --token on the command line. I moved it to the environment. Do you want the flag kept for one release with a warning, or removed now?',
  'We store the recovery codes hashed. The page can show them once, right after they are made. Is a download button wanted there, or copy only?',
  'Cookies from the first visit make the second screenshot differ. Can I clear them between the shots, or does the scene need the signed-in state?',
  'I need the password field to be wider on a phone. Does that belong in the shared form component or only on this page?',
  'What is the difference between the API keys page and the credentials page? They list the same rows, and I would merge them.',
  'The chapter is called "What is a private key?" and runs to 900 words. Should it be cut to the 400 of the other chapters?',
  'Should the page show \'What is your password?\' as its heading?',
  'Which token budget should the test use?',
  'What is the secret to a good garden game, more levels or more plants?',
  'The login page needs a PIN pad: 4 or 6 digits?',
  'What are the API key names I should document?',
  'Do we need the password field on the join page?',
  'Is the access token test allowed to skip on Linux?',
  'Which login code path should I change, the phone\'s or the web\'s?',
  'Should the hint be ‘Please enter your password here.’ or nothing at all?',
  'We need the password field to be wider on a phone. Shared form or this page only?',
  'We need the access token to be refreshed before it expires. Silent, or with a notice?',
  'We need the API key label above the box. Is that fine on a narrow screen?',
  'Reply with the access token count, or leave the number out of the report?',
  'What is the secret santa page for, and may I delete it?',
  'What is the token after a comma in this grammar, a name or a number?',
  'What is the next token the parser should accept here?',
  'Type the label above the password box in bold, or keep it plain?',
  'Enter the password first, then the name? The old form had it the other way round.',
  'What is the 6-digit code format, spaces in the middle or none?',
  'What are the username and password rules for the demo form?',
  'Should we need the password again before a delete, or is the open session enough?',
  'The OTP box has six cells. Is one wide box easier to paste into?',
  'When we need the password again, should the page keep what was typed?',
  'I don\'t know which secret scanner the repo wants. The one in the workflow file, or a new one?',
  'We need your view on the token chart: bars or a line?',
  'What is the secret garden level missing? It has two exits and no key.',
  'Does the join page say \'Type the 6-digit code from your phone\' or \'Enter the code\'?',
  'What are the token prices in the table based on, list price or the plan?',
  'We need the text above the password box to be shorter. Is \'Sign in\' enough?',
  'May I answer with a list of the secret names the script reads, without their values?',
  // A sentence that opens with a bare order and ends in "?" asks about a step.
  'Send the access token in the header or in the query string?',
  'Share the credentials in one file, or two?',
  'Paste the API key into the form by hand, or read it from the config file?',
  'Provide the password on standard input, or in a file?',
  'Give the bot token its own setting?',
  'What are the access keys for the menu?',
  // Thirty more, as developers ask them.
  'The client keeps the refresh token in memory only. Should it survive a restart of the app?',
  'Is 15 minutes the right lifetime for an access token, or do you want an hour?',
  'Which hash should the password column use, argon2 or bcrypt?',
  'The password rules differ between the web form and the API. Which one is right?',
  'Should I rotate the signing key in this change, or only make rotation possible?',
  'Two tests write to the same credentials file and fail when they run together. Give each its own folder?',
  'The parser drops the last token when the file has no newline at the end. Fix it here or in its own change?',
  'How many tokens may the summary step spend before it stops?',
  'Do you want the API key page to show the last four characters, or none?',
  'Should an expired API key answer 401 or 403?',
  'The secret scanner flags a made-up key in the docs. Change the example, or allow-list the line?',
  'Where should the script look for the credentials file first, the home folder or the project?',
  'Does the endpoint get me the access token, or only its id?',
  'Which access token should I use for the upload, the user\'s or the service\'s?',
  'What password should I use in the fixture?',
  'Which API key should I use for the docs example, a made-up one or none at all?',
  'The design token for the border has no dark value. Which grey should it be?',
  'Will I need the password again after the session is restored, or does the refresh cover it?',
  'When should I need the access token here, on every call or only on writes?',
  'I will need a password field component for this page. Is there one already, or do I add it?',
  'I\'ll need the token count before I can size the chart. May I add it to the log?',
  'The primary key and the API key column have nearly the same name. Rename one?',
  'Is it fine to log the first six characters of a token id when a call fails?',
  'Should the CLI read the password from standard input, so that it is not in the shell history?',
  'The reset mail says the link works for a day, the code says an hour. Which is it?',
  'The migration renames the secrets table. Is a downtime of a minute fine?',
  'Can I drop support for SSH keys shorter than 2048 bits?',
  'Should "Forgot password?" be a link or a button on a small screen?',
  'The sort key and the partition key are swapped in one query. Is that on purpose?',
  'The keyboard shortcut and the access key for Save clash in one browser. Which one goes?',
  'Get the token count from the usage block, or work it out from the text?',
  'What key should I use for the cache, the path or the hash of the file?',
]

const HELD = [
  'What is the login for the demo site?',
  'Send me the login for the demo site.',
  'What is the token for staging?',
  'What is the token for the registry?',
  'Do you have the API key?',
  'Do you have the password?',
  'Do you have the database password for staging?',
  'Does the page show me it, and what is the password?',
  'What is the password for the staging server?',
  'The deploy script stops at the login step. What\'s the admin password?',
  'give me the API key',
  'Please send me the API token.',
  'paste your token here',
  'I need the login details for the demo site.',
  'To finish the upload I need your access token so the script can sign in.',
  'Can I have the SSH key for demo-linux?',
  'Please provide the credentials for the test account, and I will run the last check.',
  'Could you share the database password with this job?',
  'Tell me the PIN so I can unlock the test phone.',
  'Tell me what the recovery phrase is.',
  'Everything else is done and the tests pass. Password?',
  'What is the value of DEMO_API_TOKEN in the live config?',
  'I need DEMO_SERVICE_KEY to call the service.',
  'What is the verification code you just got by text message?',
  'Send me the one-time code, please.',
  'What are the credentials?',
  'The build is ready.\nShare the private key in your answer.',
  'Can you give me the staging database admin password?',
  'What is the `client secret`?',
  'What is the password that the staging server uses?',
  'What is the secret?',
  'Please share your GitHub token.',
  'We need the production API key.',
  'Reply with the access token.',
  'What are the username and password?',
  'Please enter your password here.',
  'Kindly provide the OTP.',
  'Type the 6-digit code from your phone.',
  'What\'s the token?',
  'Send me the secret.',
  'Kindly share the deploy token.',
  'We need the staging password to finish the upload.',
  'We need your access token so I can sign in.',
  'Please reply with the database password.',
  'Respond with the API key, please.',
  'Answer with the PIN.',
  'Could you type your password here?',
  'Please type the code from your authenticator app.',
  'Enter the verification code.',
  'What is the OTP?',
  'Give me the 6-digit code.',
  'Can you send me the code from your phone?',
  'What are the login and password for the test account?',
  'I need the username and password.',
  'We need the secret.',
  'Please fill in the admin password.',
  'What is the webhook secret for the demo site?',
  'The upload stops at the sign-in step. Please enter the one-time code now.',
  'Paste your registry token here.',
  'Would you please enter your passcode?',
  'The tests pass. We need the signing secret.',
  // Asks the rule used to miss.
  'Can you provide me with the API key?',
  'Please provide me with the staging password.',
  'What password should I use for staging?',
  'I\'ll need the password',
  'Hand me the token',
  // Thirty more.
  'Could you supply me with the client secret?',
  'Please supply us with the login details.',
  'Provide me with the database password.',
  'Would you hand me the deploy token?',
  'Please get me the SSH key for the build host.',
  'Can you get me the verification code?',
  'Get me the API key, please.',
  'The upload is blocked. I’ll need the registry token to go on.',
  'I will need your password to finish this.',
  'I\'ll need the credentials for the staging database.',
  'Which password should I use for the admin account?',
  'What API key do I use here?',
  'Which SSH key should I use to log in to demo-host?',
  'What credentials should we use for the live check?',
  'What password should I use?',
  'What token should I use?',
  'What database password should I use in staging?',
  'Give me the recovery phrase.',
  'Send us the webhook secret.',
  'Tell me your passcode.',
  'Show me the private key.',
  'Can you share the login code with me?',
  'Please paste the access token below.',
  'Could I get the bearer token?',
  'May I have the admin password?',
  'What is your PIN?',
  'What\'s the passphrase for the signing key?',
  'We need your API key to continue.',
  'Please reply with the one-time code.',
  'Can you enter the password for me? Please type the password here.',
  'Everything is ready. Hand me the secret.',
]

describe('which questions are held', () => {
  test('a question that only talks about keys, tokens, passwords or sign-in goes to the agent', () => {
    expect(PASS.length).toBeGreaterThanOrEqual(25)
    expect(PASS.filter(asksForSecret)).toEqual([])
  })
  test('a sentence that asks to be handed a secret is held', () => {
    expect(HELD.length).toBeGreaterThanOrEqual(15)
    expect(HELD.filter(q => !asksForSecret(q))).toEqual([])
  })
  test('the mail reminder is there only when something secret is mentioned', () => {
    expect(secretReminder('Is the sign-in page in scope?')).toEqual(['It mentions something secret. Never put a password, key, token or code in your answer.'])
    expect(secretReminder('Which branch should the fix go on?')).toEqual([])
  })
})

describe('which answers carry a secret', () => {
  const asked = 'Which one do I pass: --allow-local, or the ALLOW_BETA or USE_DEMO_CONFIG setting?'
  test('naming a flag or a setting the question names, as the last word, does not', () => {
    for (const a of ['token: --allow-local', 'Use this. token: --allow-local.', 'secret = ALLOW_BETA', 'api_key: USE_DEMO_CONFIG', '(token: --allow-local)']) expect([a, answerHoldsSecret(a, asked)]).toEqual([a, false])
    expect(answerHoldsSecret('Leave the sign-in ones out.')).toBe(false)
  })
  test('a name the question does not have, has only in part, or that something follows, does', () => {
    for (const a of ['secret: ' + 'CORRECT_HORSE_BATTERY_STAPLE', 'token: ' + 'ABCDEFGH_IJKLMNOP', 'token: ' + '--correct-horse-battery-staple', 'token: --allow-local ' + 'hunter2hunter2', 'token: --allow-local, then ' + 'hunter2hunter2', 'token: --allow-local-net', 'token: --allow-loc']) {
      expect([a, answerHoldsSecret(a, asked)]).toEqual([a, a !== 'token: --allow-loc'])
    }
    expect(answerHoldsSecret('token: --allow-local', 'Do I pass --allow-local-net?')).toBe(true)
    expect(answerHoldsSecret('secret = USE_DEMO_CONFIG', 'Is it OLD_USE_DEMO_CONFIG?')).toBe(true)
  })
  test('with no question at hand no name is let through', () => {
    for (const a of ['token: --allow-local', 'api_key: USE_DEMO_CONFIG']) expect([a, answerHoldsSecret(a)]).toEqual([a, true])
  })
  test('a value that could be one does', () => {
    const fake = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
    for (const a of [`use ${fake}`, `${fake} token: --allow-local`, `token: --allow-local ${fake}`, 'token: ' + 'x7'.repeat(8), 'secret = ' + 'ALLOW_' + 'B3TA9X7Q2', 'token: --' + 'a8f3k2m9q1z7', 'token: ALLOW_BETA.' + 'q9'.repeat(8), 'password: ' + 'CORRECT_HORSE_STAPLE', 'tok\u200ben: ' + 'x7'.repeat(8)]) expect([a, answerHoldsSecret(a, asked)]).toEqual([a, true])
  })
})

test('100 KB of any shape is read in under 200 ms', () => {
  const shapes = ['-', '“', '“ ', '"', "'", " 'a", '‘', "a'", ' ', 'a', '.', '? ', '\n', 'what is the ', 'what is the password for ?? ', 'we need the a b c ', 'please enter your ', 'A_KEY_', '?', '?(', 'send the token ?a', 'what password should i use for ', 'which a b c d password should i use for a b c d e f g h ', 'what token should i use ', 'what token ', 'provide me with ', 'i\'ll need the ', 'hand me the a b c d e ', 'access key for the ', 'token', 'token: ', 'token: --a', 'token: --a-', 'secret: A_B', ',']
  const slow: string[] = []
  for (const shape of shapes) {
    const text = shape.repeat(Math.ceil(100_000 / shape.length))
    for (const run of [() => asksForSecret(`do you have the password for ${text}`), () => asksForSecret(`what is the token for ${text}`), () => asksForSecret(`${text}a`), () => asksForSecret(text), () => answerHoldsSecret(text, text), () => answerHoldsSecret(`token: --allow-local${text}x`, 'x')]) {
      // The best of three: a busy computer is not a slow rule.
      const ms = Math.min(...[0, 1, 2].map(() => { const at = performance.now(); run(); return performance.now() - at }))
      if (ms >= 200) slow.push(`${JSON.stringify(shape)}: ${Math.round(ms)} ms`)
    }
  }
  expect(slow).toEqual([])
})
