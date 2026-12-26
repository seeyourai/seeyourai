// The owner's Anthropic API keys, on the main computer: one list in the order they are used up, how much of each was used this month, and
// one key handed to one run of a job. Which key pays, or an account, is chosen in ai-setup/account-choice.ts, not here.
//
//   const desk = apiKeysAt(home)
//   await desk.offered(computer, by)                       the keys a job may use there, for chooseAccount
//   await desk.take(id, { computer, by, run, usd })        one of them, with its money set aside; null: not any more
//   await desk.ended(run, { error, answered })             what the end of the run says of the key: refused, resting, good. First this,
//   await desk.settle(run, cost)                           then: the run is over
//   apiKeyRoutes({ desk, computers, oldKey })              the owner's page
//
// `computer` is a worker's enrollment, or the reserved name of this computer. Nothing outside takes a key from the files. ./view.ts is for the dashboard.

export { apiKeysAt, createKeyDesk, KEY_FAILS, type KeyComputer, type KeyDesk, type StartedBy, type TakenKey } from './desk.ts'
export { apiKeyRoutes } from './routes.ts'
