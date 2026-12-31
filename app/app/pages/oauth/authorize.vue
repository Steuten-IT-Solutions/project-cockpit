<script setup lang="ts">
// The consent page of the MCP server: Claude sends the user here to connect to the ERP. Without
// a login the page sends to the login (which comes back here); then the user allows or declines
// the access, and the browser goes back to Claude with a one-time code (server/api/oauth).
definePageMeta({ layout: false })
useHead({ title: 'Zugriff erlauben · Cockpit' })

interface Check {
  error?: string
  redirect?: string
  login?: boolean
  client?: { name: string, redirectHost: string }
  username?: string
}

const route = useRoute()
// In the browser only: the check may store this request in the session for after the login,
// and the cookie of a request made during the server render would not reach the browser.
const { data, error: failed } = useFetch<Check>('/api/oauth/authorize', { query: route.query, server: false })
const error = ref<string | null>(null)
const busy = ref(false)
// Off by default: reading is enough for questions; drafts only when the user wants them.
const drafts = ref(false)
// Also off by default: unlike drafts, this changes existing articles and price lists.
const catalog = ref(false)

watch(data, async (check) => {
  if (check?.redirect !== undefined) await navigateTo(check.redirect, { external: true })
  else if (check?.login === true) await navigateTo('/login')
}, { immediate: true })

async function answer(allow: boolean) {
  busy.value = true
  error.value = null
  try {
    const query = new URLSearchParams(Object.entries(route.query).map(([k, v]) => [k, String(v ?? '')])).toString()
    const result = await cockpitPost<{ redirect: string }>('/api/oauth/consent', { query, allow, drafts: allow && drafts.value, catalog: allow && catalog.value })
    await navigateTo(result.redirect, { external: true })
  }
  catch (e) {
    error.value = errorMessage(e)
    busy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-default px-4">
    <UCard class="w-full max-w-md">
      <template #header>
        <h1 class="text-lg font-semibold text-highlighted">
          Zugriff auf das ERP erlauben
        </h1>
      </template>
      <UAlert v-if="failed" color="error" variant="subtle" title="Die Anfrage konnte nicht geprüft werden. Bitte versuche es in Claude noch einmal." />
      <UAlert v-else-if="data?.error" color="error" variant="subtle" :title="data.error" />
      <div v-else-if="data?.client" class="space-y-4">
        <p class="text-sm text-default">
          <strong class="text-highlighted">{{ data.client.name }}</strong> möchte als
          <strong class="text-highlighted">{{ data.username }}</strong> die Daten des ERP lesen: Rechnungen, Angebote,
          Kunden, Artikel, Zeiten, Eingangsrechnungen, Lieferanten und Auswertung, soweit deine Rollen sie öffnen.
        </p>
        <UCheckbox
          v-model="drafts"
          label="Auch Entwürfe anlegen, Eingangsrechnungen erfassen und berichtigen"
          description="Rechnungs-, Angebots- und Auftragsentwürfe, Zeiten und Kunden; dazu Belege hochladen und als Eingangsrechnung erfassen, Angaben und Zahlvermerk erfasster Eingangsrechnungen ändern. Fertigstellen, versenden, stornieren und Zahlungen zu eigenen Rechnungen buchen geht weiterhin nur hier im Cockpit."
        />
        <UCheckbox
          v-model="catalog"
          label="Auch Artikel und Preislisten pflegen"
          description="Artikel anlegen, ändern und archivieren, Preise in Preislisten eintragen, ändern und löschen, Kundenkategorien anlegen. Bestehende Rechnungen und Angebote behalten ihre Preise."
        />
        <p class="text-sm text-muted">
          {{ catalog ? 'Andere bestehende Daten ändern oder löschen kann das Programm nicht.' : drafts ? 'Andere bestehende Daten ändern oder löschen kann das Programm nicht.' : 'Ändern kann das Programm nichts.' }}
          Nach dem Erlauben geht es zurück zu {{ data.client.redirectHost }}.
          Die Verbindung kannst du jederzeit unter „Mehr“ → „Verbundene Apps“ trennen.
        </p>
        <UAlert v-if="error" color="error" variant="subtle" :title="error" />
        <div class="flex flex-col gap-2 sm:flex-row-reverse">
          <UButton block :loading="busy" @click="answer(true)">
            Zugriff erlauben
          </UButton>
          <UButton block color="neutral" variant="outline" :disabled="busy" @click="answer(false)">
            Ablehnen
          </UButton>
        </div>
      </div>
      <p v-else class="text-sm text-muted">
        Einen Moment …
      </p>
    </UCard>
  </div>
</template>
