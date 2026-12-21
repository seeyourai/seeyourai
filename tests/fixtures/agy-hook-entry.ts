// The hook command a test's plugin runs in place of `seeyourai internal agy-hook ...`: the same
// handler, without the CLI around it. Arguments as the launcher gets them: internal agy-hook <event> <botDir>.
import { cmdAgyHook } from '../../src/harness/antigravity/hook.ts'

await cmdAgyHook(process.argv.slice(4))
