// Browser entry for the dashboard. Bundled by Bun.build on first use and served at
// /next.js. No CDN and no other build step.

import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { MessengerView } from './views/MessengerView.tsx'
import { registerComputer } from './bot-identity.ts'
import { startReach } from './reach-page.ts'
import { isMessengerShell, SHELL_META } from './messenger.ts'

const el = document.getElementById('root')
// A device approved for a person is served the messenger shell (a meta marker the server puts in the page): the admin
// app is never mounted for it, so it fires none of the admin calls the server would refuse anyway.
const messenger = isMessengerShell(document.querySelector(`meta[name="${SHELL_META}"]`)?.getAttribute('content'))
// This computer's name as the server knows it, until (or unless) the computers list gives one.
registerComputer(document.querySelector('meta[name="sya-computer"]')?.getAttribute('content'))
if (el) createRoot(el).render(messenger ? <MessengerView /> : <App />)

// Is the computer there: asked at once, so a page kept on the phone says so instead of loading for ever.
startReach()

// The service worker makes the app installable. Its scope is the site root, so it is
// served from / with Service-Worker-Allowed: /. A failed registration never blocks the app.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
  })
}
