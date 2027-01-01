// Registers the service worker (public/sw.js) on every page, not only when push is switched
// on: it also keeps the offline page, which appears instead of the browser's error page when
// the device has no network. Registering again when it is already there changes nothing.
export default defineNuxtPlugin(() => {
  if (!('serviceWorker' in navigator)) return
  // Customers opening a link from an e-mail get nothing installed on their device.
  if (['/bestaetigen', '/widerruf'].includes(useRoute().path)) return
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // E.g. Firefox in a private window: then the browser's own error page appears offline.
  })
})
