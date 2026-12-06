// shadcn/ui's helpers (components.json "utils"): `cn` joins class names and resolves Tailwind conflicts
// (the later of `p-2` and `p-3` wins). The generated components import it from the `cn` package
// directly, as shadcn's docs now do; our own code imports it from here.
export { cn } from 'cn'
