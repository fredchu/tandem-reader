import { mount } from 'svelte'
import App from './App.svelte'
import './app.css'
import './fonts/noto-serif-tc.css'
import './fonts/lxgw-wenkai-tc.css'
import { applyPrefs } from './lib/prefs.svelte'
import { flush } from './lib/api'
import { guestCode } from './lib/guest'

history.scrollRestoration = 'manual'
applyPrefs()
// 訪客：不送主站待存的進度、不裝離線小幫手（它在登入鎖後面，也會把主站外殼塞進訪客的瀏覽器）
if (!guestCode) flush()
if (!guestCode && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker?.register('/sw.js').catch(() => {})
}
mount(App, { target: document.getElementById('app')! })
