// Which dashboard addresses are the change queue's (changes-routes.ts), apart so that a caller asking only this loads no routes.

export const isBrainChangePath = (p: string): boolean => p === '/api/brain-changes' || p.startsWith('/api/brain-changes/')
