// The built-in brand pack's name fields, as plain data with no imports, so the dashboard's page
// (which may not load node: modules) and brand.ts's fallback agree. brand/seeyourai/brand.json is
// the pack itself; tests/brand.test.ts checks that this copy matches it.

export const DEFAULT_BRAND_FIELDS = { id: 'seeyourai', name: 'See Your AI', shortName: 'See Your AI', tagline: 'your agents' } as const
