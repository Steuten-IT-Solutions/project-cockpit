<script setup lang="ts">
import type { ElsterState } from '#shared/lib/elster'
import { periodLabel } from '#shared/lib/vat'

// Checking and sending one month over ELSTER, inside the month's card on the page "Umsatzsteuer".
// "Test" sends with the test tax number and the test marker: ELSTER answers like for a real
// return, but no tax office processes it. Without "Test" the return is filed for real and the
// month is recorded as filed with the transfer ticket.

const props = defineProps<{ period: string, state: ElsterState, corrected: boolean }>()
const emit = defineEmits<{ sent: [] }>()
const { busy, run } = useAction()
const { time } = useFormat()
const { open } = useOpenFile()

const test = ref(true)
const pin = ref('')
const missing = computed(() => (test.value ? props.state.missingTest : props.state.missing))
const hasCertificate = computed(() => props.state.settings.certificateName !== null)
const transmissions = computed(() => props.state.transmissions.filter(t => t.period === props.period))

const check = ref<{ ok: boolean, errors: string[], hints: string[], pdf: string | null } | null>(null)
watch(test, () => { check.value = null })

async function runCheck() {
  check.value = await run(`check-${props.period}`, () => cockpitPost<{ ok: boolean, errors: string[], hints: string[], pdf: string | null }>('/api/erp/vat/elster/check', { period: props.period, test: test.value }))
}

/** Saves the preview ERiC printed as a file (a download, not a page of the cockpit). */
function downloadPreview() {
  if (!check.value?.pdf) return
  const bytes = Uint8Array.from(atob(check.value.pdf), c => c.charCodeAt(0))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  link.download = `ustva-${props.period}-vorschau.pdf`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

async function send() {
  await run(`send-${props.period}`, () => cockpitPost<{ ok: boolean }>('/api/erp/vat/elster/send', { period: props.period, pin: pin.value, test: test.value }))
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
        Echt: Die {{ corrected ? 'berichtigte ' : '' }}Voranmeldung {{ periodLabel(period) }} geht an dein Finanzamt und gilt damit als abgegeben.
      </template>
    </p>

    <UAlert
      v-if="missing.length > 0" color="neutral" variant="subtle" icon="i-lucide-info"
      :title="`Vorher fehlt noch: ${missing.join(', ')}.`"
      :actions="[{ label: 'Zu den ELSTER-Einstellungen', to: '#elster', color: 'neutral', variant: 'outline' }]" />

    <template v-else>
      <div class="flex flex-wrap gap-2">
        <UButton color="neutral" variant="outline" icon="i-lucide-shield-check" :loading="busy === `check-${period}`" @click="runCheck">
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
          :loading="busy === `send-${period}`">
          {{ test ? 'Test senden' : corrected ? 'Berichtigung senden' : 'Voranmeldung senden' }}
        </UButton>
      </form>
      <p v-else class="text-xs text-muted">
        Zum Senden fehlt noch das ELSTER-Zertifikat.
      </p>
    </template>

    <ul v-if="transmissions.length > 0" class="space-y-1 border-t border-default pt-2 text-xs">
      <li v-for="t in transmissions" :key="t.id" class="flex flex-wrap items-center gap-2">
        <UBadge :color="t.ok ? 'success' : 'error'" variant="subtle" :label="t.ok ? 'übermittelt' : 'fehlgeschlagen'" />
        <span>{{ t.test ? 'Test' : 'Echt' }} · {{ time(t.createdAt) }}<template v-if="t.ticket"> · Ticket {{ t.ticket }}</template></span>
        <UButton v-if="t.hasProtocol" size="xs" color="neutral" variant="link" @click="open(`/api/erp/vat/elster/transmissions/${t.id}`)">
          Protokoll
        </UButton>
        <span v-if="!t.ok && t.messages.length > 0" class="basis-full text-error">{{ t.messages.join(' ') }}</span>
      </li>
    </ul>
  </div>
</template>
