<script setup lang="ts">
// Sends the receipts captured without a network (public/offline.html) to the server, as soon
// as the app runs with a network and a login: when a page opens, when the network comes back
// and when the app returns from the background. Each one is deleted on the phone only after
// the server took it. Also shows a hint while the device is offline.
//
// Why not in the service worker in the background: background sync exists only in Chrome on
// Android, and the worker has no CSRF token. Sending from the open page works everywhere.
const notice = useNotice()
const online = ref(true)
const problems = ref(0)
let running = false

async function sync() {
  if (running || !navigator.onLine) return
  running = true
  let sent = 0
  try {
    for (const receipt of await offlineReceipts()) {
      if (receipt.problem !== null) continue
      const body = new FormData()
      body.append('file', new Blob([receipt.data], { type: receipt.type }), receipt.name)
      body.append('note', receipt.note)
      body.append('capturedAt', receipt.capturedAt)
      try {
        await $fetch('/api/erp/incoming/offline', { method: 'POST', body, headers: { 'X-CSRF-Token': useCockpitSession().value?.csrf ?? '' } })
      }
      catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        // Refused for this file (e.g. not a photo or PDF): keep it with the reason, try the next.
        if (status === 400 || status === 413 || status === 422) {
          await markOfflineReceipt(receipt, errorMessage(error))
          continue
        }
        // No network after all, session expired (403) or server trouble: try again later.
        break
      }
      await removeOfflineReceipt(receipt.id)
      sent++
    }
    problems.value = (await offlineReceipts()).filter(r => r.problem !== null).length
  }
  catch {
    // IndexedDB not usable here (e.g. a private window): nothing was captured offline either.
  }
  finally {
    running = false
  }
  if (sent > 0) {
    notice.ok(sent === 1
      ? '1 offline erfasster Beleg hochgeladen. Er wartet unter Eingangsrechnungen.'
      : `${sent} offline erfasste Belege hochgeladen. Sie warten unter Eingangsrechnungen.`)
  }
}

function update() {
  online.value = navigator.onLine
  if (online.value) void sync()
}
function onVisible() {
  if (document.visibilityState === 'visible') update()
}

onMounted(() => {
  update()
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  window.removeEventListener('online', update)
  window.removeEventListener('offline', update)
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<template>
  <!-- Plain links: offline.html is a page of its own, not part of the app. -->
  <UAlert
    v-if="!online"
    color="warning"
    variant="subtle"
    icon="i-lucide-wifi-off"
    title="Du bist offline."
    description="Daten werden erst wieder geladen, wenn du Netz hast. Belege kannst du trotzdem erfassen."
    :actions="[{ label: 'Beleg offline erfassen', to: '/offline.html', external: true, color: 'warning', variant: 'solid' }]"
    class="mb-4"
  />
  <UAlert
    v-else-if="problems > 0"
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    :title="problems === 1 ? '1 offline erfasster Beleg wurde nicht angenommen.' : `${problems} offline erfasste Belege wurden nicht angenommen.`"
    :actions="[{ label: 'Ansehen', to: '/offline.html', external: true, color: 'error', variant: 'outline' }]"
    class="mb-4"
  />
</template>
