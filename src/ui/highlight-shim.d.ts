// What highlight-entry.ts uses of highlight.js, as types of our own (tsconfig.json `paths` points
// highlight.js/lib/* here). highlight.js's own types pull in the DOM library
// (`/// <reference lib="dom" />`), which the server's TypeScript config leaves out on purpose and
// which tests importing highlight-entry.ts would drag in. The package itself is what is bundled.
declare const hljs: {
  registerLanguage(name: string, language: unknown): void
  highlight(code: string, options: { language: string; ignoreIllegals?: boolean }): { value: string }
}
export default hljs
