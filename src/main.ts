import { mount } from 'svelte'
import App from './App.svelte'
import './app.css'
import './fonts/noto-serif-tc.css'
import './fonts/lxgw-wenkai-tc.css'
import { applyPrefs } from './lib/prefs.svelte'
import { flush } from './lib/api'

history.scrollRestoration = 'manual'
applyPrefs()
flush()
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker?.register('/sw.js').catch(() => {})
}
mount(App, { target: document.getElementById('app')! })
