// What the dashboard's pages may use of instances: pure words and shapes, with no files and no Node.

export { cloneHref, placeCloneLines, sideLabel, sidePreview, type CloneSide, isCloneDiagnostic, waitingOnOriginal } from './clone-chat.ts'
export { limitWords } from './clone-limit-words.ts'
export { UNSEEN_AFTER_MS, cloneUnseen } from './clone-unseen.ts'
export { instanceAge } from './instance-age.ts'
export { staleCloneLine } from './instance-version.ts'
export { cloneTitle } from '../workers/view.ts'
