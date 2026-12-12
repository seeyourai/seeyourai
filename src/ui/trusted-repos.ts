// The install-wide list of repos trusted to install: the list after an add or a remove. The server normalises
// and validates, and its reason is what the page shows.

/** The list with `url` added (once); the server turns it into the one name for that repo. */
export const withRepo = (repos: readonly string[], url: string): string[] => {
  const u = url.trim()
  return u === '' ? [...repos] : [...repos, u]
}

/** The list without `repo`. */
export const withoutRepo = (repos: readonly string[], repo: string): string[] => repos.filter(r => r !== repo)
