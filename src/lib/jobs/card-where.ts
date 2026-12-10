// Where a card runs and which lane it sits in while a job works on it. Free of Node, so the dashboard's pages can use it.

/** Where a card asks to run: a label `on:<computer>`. Null = it does not say (then: this computer). */
export function cardWorker(task: { labels?: readonly string[] }): string | null {
  for (const l of task.labels ?? []) {
    const m = /^on:\s*([a-z0-9][a-z0-9._-]{0,62})$/i.exec(l.trim())
    if (m) return m[1]!.toLowerCase()
  }
  return null
}

/** The lane a card is in while a job works on it: "In Progress" on any board that has it, else the second lane of a board with three or more; null = none. */
export function inProgressLane(statuses: readonly string[]): string | null {
  return statuses.find(s => /^in[ -]?progress$/i.test(s.trim())) ?? (statuses.length >= 3 ? statuses[1]! : null)
}
