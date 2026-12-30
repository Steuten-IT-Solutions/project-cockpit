<script setup lang="ts">
// Checking and sending one return over ELSTER; used for a month (VatElsterMonth.vue) and for the
// yearly returns (pages/erp/annual.vue). "Test" sends with the test tax number and the test
// marker: ELSTER answers like for a real return, but no tax office processes it.

const props = defineProps<{
  /** Address of the routes "<api>/check" and "<api>/send"; `body` says which return is meant. */
  api: string
  body: Record<string, unknown>
  /** File name of the preview, without extension. */
  fileName: string
  /** ELSTER settings that are missing. */
  missing: string[]
  missingTest: string[]
  hasCertificate: boolean
  /** What else stops filing it for real; a test is still possible. */
  problems?: string[]
  /** "Die Voranmeldung November 2026": what goes to the tax office. */
  subject: string
  sendLabel: string
  settingsLink: string
}>()
const emit = defineEmits<{ sent: [] }>()
const { busy, run } = useAction()

const test = ref(true)
const pin = ref('')
const missing = computed(() => (test.value ? props.missingTest : props.missing))
const stops = computed(() => (test.value ? [] : props.problems ?? []))

interface Check { ok: boolean, errors: string[], hints: string[], pdf: string | null }
const check = ref<Check | null>(null)
watch([test, () => JSON.stringify(props.body)], () => { check.value = null })

async function runCheck() {
  check.value = await run(`check-${props.fileName}`, () => cockpitPost<Check>(`${props.api}/check`, { ...props.body, test: test.value }))
}

/** Saves the preview ERiC printed as a file (a download, not a page of the cockpit). */
function downloadPreview() {
  if (!check.value?.pdf) return
  const bytes = Uint8Array.from(atob(check.value.pdf), c => c.charCodeAt(0))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  link.download = `${props.fileName}-vorschau.pdf`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

async function send() {
  await run(`send-${props.fileName}`, () => cockpitPost<{ ok: boolean }>(`${props.api}/send`, { ...props.body, pin: pin.value, test: test.value }))
  // The PIN is only kept for this one request.
  pin.value = ''
  check.value = null
  // Also after a failure: a transmission that reached ELSTER is listed with its messages.
  emit('sent')
}
</script>

<template>
  <div class="space-y-3 rounded-md border border-default p-3 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="font-medium text-highlighted">
        Aus dem ERP senden
      </p>
      <USwitch v-model="test" label="Nur Test" />
    </div>
    <p class="text-xs text-muted">
      <template v-if="test">
        Test: Die Daten gehen mit einer Test-Steuernummer an ELSTER und werden dort geprüft, aber von keinem Finanzamt bearbeitet.
      </template>
      <template v-else>
        Echt: {{ subject }} geht an dein Finanzamt und gilt damit als abgegeben.
      </template>
    </p>

    <UAlert
      v-if="missing.length > 0" color="neutral" variant="subtle" icon="i-lucide-info"
      :title="`Vorher fehlt noch: ${missing.join(', ')}.`"
      :actions="[{ label: 'Zu den ELSTER-Einstellungen', to: settingsLink, color: 'neutral', variant: 'outline' }]" />
    <UAlert v-for="p in stops" v-else-if="stops.length > 0" :key="p" color="neutral" variant="subtle" icon="i-lucide-info" :title="p" />

    <template v-else>
      <div class="flex flex-wrap gap-2">
        <UButton color="neutral" variant="outline" icon="i-lucide-shield-check" :loading="busy === `check-${fileName}`" @click="runCheck">
          Prüfen
        </UButton>
        <UButton v-if="check?.pdf" color="neutral" variant="ghost" icon="i-lucide-file-down" @click="downloadPreview">
          Vorschau (PDF)
        </UButton>
      </div>
      <div v-if="check" class="space-y-1">
        <UAlert v-if="check.ok && check.hints.length === 0" color="success" variant="subtle" icon="i-lucide-check" title="ELSTER hat nichts zu beanstanden." />
        <UAlert v-for="e in check.errors" :key="e" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="e" />
        <UAlert v-for="h in check.hints" :key="h" color="warning" variant="subtle" icon="i-lucide-info" :title="`Hinweis: ${h}`" />
      </div>

      <form v-if="hasCertificate" class="flex flex-wrap items-end gap-2" @submit.prevent="send">
        <UFormField label="PIN des Zertifikats">
          <UInput v-model="pin" type="password" autocomplete="off" class="w-48" />
        </UFormField>
        <UButton
          type="submit" :color="test ? 'neutral' : 'primary'" icon="i-lucide-send" :disabled="pin === '' || check?.ok === false"
          :loading="busy === `send-${fileName}`">
          {{ test ? 'Test senden' : sendLabel }}
        </UButton>
      </form>
      <p v-else class="text-xs text-muted">
        Zum Senden fehlt noch das ELSTER-Zertifikat.
      </p>
    </template>

    <slot />
  </div>
</template>
