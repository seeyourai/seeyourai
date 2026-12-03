import { down, guard, ours, ROOT } from './env.ts'
guard()
if (!ours()) { console.log('demo: not running'); process.exit(0) }
await down()
console.log(`demo: stopped, ${ROOT} removed`)
