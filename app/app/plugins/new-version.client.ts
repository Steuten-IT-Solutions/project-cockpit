import { CHECK_EVERY_MS, dueForCheck, isNewerBuild } from '#shared/lib/appVersion'

// Notices a new version of the cockpit while the app is open.
//
// Why: the app is a single page application. Once loaded, it keeps running the code it was
// started with; moving between pages does not load new code. On the phone, the installed app is
// usually not closed but only sent to the background, so after a deploy it showed the old version
// until it was closed and opened again.
//
// How: every build of Nuxt writes its id to /_nuxt/builds/latest.json. The app compares that id
// with the one it was built with: when it comes back to the front, when the network returns and
// every five minutes while it is visible (at most once a minute). On a new version
// 1. Nuxt's own "app:manifest:update" hook is called: the next tap on a link then loads the new
//    version from the server instead of switching pages inside the old one (Nuxt's built-in
//    chunk-reload plugin). Unsaved forms are still saved first, because leaving a page saves.
// 2. A message with a "Neu laden" button appears, for when one wants the new version right away.
// The page is never reloaded by itself, so nothing that is being typed gets lost.
//
// Nuxt has the same check built in, but only once an hour and with timers, which a phone stops
// while the app is in the background. Its finding lands in the same hook, so it shows the same
// message.
export default defineNuxtPlugin((nuxtApp) => {
  const config = useRuntimeConfig().app
  const runningId = config.buildId ?? ''
  // Usually /_nuxt/builds/latest.json; built from the settings in case the folder ever moves.
  const latestUrl = `${(config.cdnURL || config.baseURL).replace(/\/$/, '')}/${config.buildAssetsDir.replace(/^\/|\/$/g, '')}/builds/latest.json`
  const toast = useToast()
  let lastCheck: number | null = null
  let announced = false

  async function check() {
    if (announced || document.visibilityState !== 'visible' || !navigator.onLine) return
    if (!dueForCheck(lastCheck, Date.now())) return
    lastCheck = Date.now()
    try {
      // The time in the address and no-store: past every cache, the answer must be fresh.
      const response = await fetch(`${latestUrl}?${Date.now()}`, { cache: 'no-store' })
      if (!response.ok) return
      const latest: unknown = await response.json()
      if (!announced && isNewerBuild(runningId, latest)) await nuxtApp.callHook('app:manifest:update', latest as { id: string, timestamp: number })
    }
    catch {
      // No network or a deploy in progress: ask again next time.
    }
  }

  nuxtApp.hook('app:manifest:update', () => {
    if (announced) return
    announced = true
    toast.add({
      id: 'new-version',
      title: 'Neue Version verfügbar',
      description: 'Lade die App neu, um die Änderungen zu sehen. Beim nächsten Seitenwechsel passiert das von selbst.',
      icon: 'i-lucide-refresh-cw',
      color: 'info',
      // Stays until it is used or closed.
      duration: 0,
      actions: [{ label: 'Neu laden', icon: 'i-lucide-refresh-cw', onClick: () => window.location.reload() }],
    })
  })

  onNuxtReady(() => {
    document.addEventListener('visibilitychange', () => void check())
    window.addEventListener('online', () => void check())
    window.setInterval(() => void check(), CHECK_EVERY_MS)
  })
})
