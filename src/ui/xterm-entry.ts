// The Terminal page's terminal (xterm.js and its fit addon), as a bundle of its own (/xterm.js,
// built like /highlight.js): FullTerminal.tsx imports it when a terminal is shown, so the page every
// chat opens with carries none of it (it was a sixth of the dashboard's bundle).

export { Terminal } from '@xterm/xterm'
export { FitAddon } from '@xterm/addon-fit'
