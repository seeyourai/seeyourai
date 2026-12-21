// The questions a program's own screen can be stuck on.


export const screenOf = <S extends string>(find: (pane: string | null | undefined) => S | null, says: Record<S, string>) => (pane: string | null | undefined) => {
  const shown = find(pane)
  if (!shown) return null
  return { kind: shown === 'trust' || shown === 'login' ? shown : shown === 'terms' ? 'first-run' : 'prompt', says: says[shown] } as { kind: 'trust' | 'login' | 'first-run' | 'prompt'; says: string }
}
