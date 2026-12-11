// The model list in "Runs on" settings belongs to ONE harness. A list is stored with the key it
// was asked for, and shown only while that key is the one picked, so a late answer for the harness
// just left can never fill the dropdown of the one just chosen.

export type Loaded<T> = { key: string; choices: T | null } | null

/** The key a request is for: the harness picked, and whether it is the one already saved. */
export const choicesKey = (target: string, current: string): string => `${target}${target === current ? ':saved' : ':new'}`

/** A response arrives: keep it. Whether it still matters is decided when it is read. */
export const received = <T,>(key: string, choices: T | null): Loaded<T> => ({ key, choices })

/** What to show for `key`: the list, or `undefined` while the list for THIS key is not in yet. */
export function choicesFor<T>(loaded: Loaded<T>, key: string): T | null | undefined {
  return loaded && loaded.key === key ? loaded.choices : undefined
}

/** The model to hold after picking a harness: nothing (system default), or the saved one when going back to it. */
export const modelAfterSwitch = (target: string, current: string, saved: string): string => (target === current ? saved : '')
