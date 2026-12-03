// Browser entry for the dashboard. Bundled by Bun.build on first use and served at
// /next.js. No CDN and no other build step.

import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

const el = document.getElementById('root')
if (el) createRoot(el).render(<App />)

// The service worker makes the app installable. Its scope is the site root, so it is
// served from / with Service-Worker-Allowed: /. A failed registration never blocks the app.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
  })
}
