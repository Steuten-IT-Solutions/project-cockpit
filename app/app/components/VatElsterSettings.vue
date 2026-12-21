<script setup lang="ts">
import { ELSTER_PRIVACY_LETTER_URL, ELSTER_PRIVACY_NOTICE, type ElsterState } from '#shared/lib/elster'

// Settings for sending the VAT return over ELSTER, on the page "Umsatzsteuer": first the privacy
// information the ERiC licence requires before use (§ 5), then tax office, Hersteller-ID,
// Wirtschafts-Identifikationsnummer and the certificate.

const props = defineProps<{ state: ElsterState }>()
const emit = defineEmits<{ changed: [] }>()
const { busy, run } = useAction()
const { time } = useFormat()
const csrf = computed(() => useCockpitSession().value?.csrf ?? '')

// Folded like the months; the link "Zu den ELSTER-Einstellungen" (#elster) opens it.
const route = useRoute()
// The hash never reaches the server, so it is checked once the page runs in the browser.
const open = ref(false)
function openOnHash() {
  if (route.hash !== '#elster') return
  open.value = true
  void nextTick(() => document.getElementById('elster')?.scrollIntoView())
}
onMounted(openOnHash)
watch(() => route.hash, openOnHash)

const read = ref(false)
async function confirmPrivacy() {
  if (await run('privacy', () => cockpitPost('/api/erp/vat/elster/privacy')) !== null) emit('changed')
}

// The tax offices come from ERiC on the server (561 offices); loaded when the form is shown.
const offices = ref<{ value: string, label: string }[]>([])
const officeProblem = ref<string | null>(null)
async function loadOffices() {
  try {
    const answer = await $fetch<{ offices: { id: string, name: string, state: string }[] }>('/api/erp/vat/elster/offices')
    offices.value = answer.offices.map(o => ({ value: o.id, label: `${o.name} (${o.id}, ${o.state.replace(/\s*\(\d+\)$/u, '')})` }))
  }
  catch (e) {
    officeProblem.value = errorMessage(e)
  }
}
watch(() => props.state.settings.privacyConfirmed, (confirmed) => { if (confirmed && offices.value.length === 0) void loadOffices() }, { immediate: true })

const form = reactive({ taxOffice: '', manufacturerId: '', economicId: '' })
watch(() => props.state.settings, (s) => {
  form.taxOffice = s.taxOffice ?? ''
  form.manufacturerId = s.manufacturerId ?? ''
  form.economicId = s.economicId ?? ''
}, { immediate: true })
async function save() {
  if (await run('elster-save', () => cockpitSend('PUT', '/api/erp/vat/elster', { ...form })) !== null) emit('changed')
}

async function uploadCertificate(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file === undefined) return
  const body = new FormData()
  body.append('certificate', file)
  const result = await run('certificate', () => $fetch<{ message: string }>('/api/erp/vat/elster/certificate', { method: 'POST', body, headers: { 'X-CSRF-Token': csrf.value } }))
  input.value = ''
  if (result !== null) emit('changed')
}
async function removeCertificate() {
  if (await run('certificate-delete', () => cockpitSend('DELETE', '/api/erp/vat/elster/certificate')) !== null) emit('changed')
}
</script>

<template>
  <UCard id="elster">
    <template #header>
      <FoldHeader title="Versand über ELSTER" :open="open" @toggle="open = !open">
        <UBadge
          :color="state.missing.length === 0 && state.settings.certificateName ? 'success' : 'neutral'" variant="subtle"
          :label="state.missing.length === 0 && state.settings.certificateName ? 'bereit' : 'nicht eingerichtet'" />
      </FoldHeader>
    </template>
    <template v-if="open" #default>

    <div v-if="!state.settings.privacyConfirmed" class="space-y-3 text-sm">
      <p>
        Bevor das ERP Daten an die Finanzverwaltung sendet, nimm bitte diese Hinweise zur Kenntnis.
      </p>
      <div class="rounded-md border border-default p-3">
        <p class="mb-1 font-medium text-highlighted">
          Datenschutzhinweis durch die Finanzverwaltung:
        </p>
        <p class="text-muted">
          „{{ ELSTER_PRIVACY_NOTICE }}“
        </p>
      </div>
      <p>
        Wie die Steuerverwaltung mit deinen Daten umgeht, steht im Schreiben
        <ExternalLink :href="ELSTER_PRIVACY_LETTER_URL">
          „Allgemeine Informationen zur Umsetzung der datenschutzrechtlichen Vorgaben der Artikel 12 bis 14 der Datenschutz-Grundverordnung in der Steuerverwaltung“
        </ExternalLink>
        (PDF des Bundeszentralamts für Steuern).
      </p>
      <UCheckbox v-model="read" label="Ich habe den Datenschutzhinweis und das Informationsschreiben zur Kenntnis genommen." />
      <UButton icon="i-lucide-check" :disabled="!read" :loading="busy === 'privacy'" @click="confirmPrivacy">
        Bestätigen
      </UButton>
    </div>

    <div v-else class="space-y-4 text-sm">
      <p class="text-xs text-muted">
        Datenschutzhinweise bestätigt am {{ state.settings.privacyConfirmedAt ? time(state.settings.privacyConfirmedAt) : '' }}.
        <ExternalLink :href="ELSTER_PRIVACY_LETTER_URL">
          Informationsschreiben ansehen
        </ExternalLink>
      </p>

      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField label="Finanzamt" help="Steht auf jedem Schreiben deines Finanzamts; die Steuernummer kommt aus den Firmendaten." class="sm:col-span-2">
          <UInputMenu
            v-model="form.taxOffice" :items="offices" value-key="value" open-on-focus placeholder="Finanzamt suchen …" class="w-full"
            :loading="offices.length === 0 && officeProblem === null" />
          <p v-if="officeProblem" class="mt-1 text-xs text-error">
            {{ officeProblem }}
          </p>
        </UFormField>
        <UFormField label="Hersteller-ID" help="Fünfstellig, kommt per E-Mail vom ELSTER-Entwicklerbereich.">
          <UInput v-model="form.manufacturerId" inputmode="numeric" maxlength="5" class="w-full" />
        </UFormField>
        <UFormField label="Wirtschafts-Identifikationsnummer" help="Falls schon zugeteilt: DE und neun Ziffern. Ohne sie gibt ELSTER nur einen Hinweis.">
          <UInput v-model="form.economicId" placeholder="DE123456789" class="w-full" />
        </UFormField>
      </div>
      <UButton :loading="busy === 'elster-save'" @click="save">
        Speichern
      </UButton>

      <div class="space-y-2 border-t border-default pt-3">
        <p class="font-medium text-highlighted">
          ELSTER-Zertifikat
        </p>
        <p v-if="state.settings.certificateName" class="text-muted">
          {{ state.settings.certificateName }}, hochgeladen am {{ state.settings.certificateUploadedAt ? time(state.settings.certificateUploadedAt) : '' }}.
        </p>
        <p class="text-xs text-muted">
          Die Zertifikatsdatei (.pfx) aus deinem Mein-ELSTER-Konto. Sie wird verschlüsselt gespeichert; die PIN gibst du bei jedem Versand neu ein, sie wird nirgends gespeichert.
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <input
            type="file" accept=".pfx,.p12,application/x-pkcs12" :disabled="busy === 'certificate'"
            class="text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-primary/15 file:px-4 file:py-2 file:font-medium file:text-primary"
            @change="uploadCertificate">
          <UButton v-if="state.settings.certificateName" size="sm" color="neutral" variant="ghost" :loading="busy === 'certificate-delete'" @click="removeCertificate">
            Entfernen
          </UButton>
        </div>
      </div>

      <UAlert
        v-if="state.missing.length > 0" color="neutral" variant="subtle" icon="i-lucide-info"
        :title="`Für den Versand fehlt noch: ${state.missing.join(', ')}.`" />

      <p class="border-t border-default pt-3 text-xs text-muted">
        Gut zu wissen: Jede Übermittlung wird mit den gesendeten Daten und dem Übertragungsprotokoll im ERP gespeichert und ist damit Teil der stündlichen Datensicherung.
        ERiC, die Versandsoftware der Finanzverwaltung, schreibt auf dem Server zusätzlich Protokolldateien, die Teile der gesendeten Daten enthalten können;
        nur das Cockpit kann sie lesen, nach 90 Tagen werden sie gelöscht.
      </p>
    </div>
    </template>
  </UCard>
</template>
