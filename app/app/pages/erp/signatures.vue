<script setup lang="ts">
import { SIGNATURE_KINDS } from '#shared/lib/signatures'
import type { Customer, SignaturePage, SignatureSummary } from '#shared/types/erp'

// Signatures: hourly rate agreements, terms for future orders, and signed quotes and order
// confirmations. Orders without a quote have their own page (pages/erp/orders.vue). Signed on site on pages/erp/sign.vue, or confirmed by the customer on
// pages/bestaetigen.vue, behind a link sent by e-mail. ?customer= comes from the customer's page.
useHead({ title: 'Unterschriften · Cockpit' })
const route = useRoute()
const { data, refresh } = await useFetch<SignaturePage>('/api/erp/signatures')
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()
const { time } = useFormat()

const KINDS = [{ value: 'rate' as const, label: 'Stundensatz (einmal je Kunde, mit AGB)' }, { value: 'terms' as const, label: 'Nur AGB für künftige Aufträge' }]
const customerQuery = typeof route.query.customer === 'string' ? route.query.customer : ''
const ALL = 'all'
const filter = ref(customerQuery === '' ? ALL : customerQuery)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the form: added to the choices, without reloading the form. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...data.value.customers] }
}
const list = computed(() => (data.value?.signatures ?? []).filter(s => s.kind !== 'job' && (filter.value === ALL || String(s.customerId) === filter.value)))
async function created(id: number) {
  await refresh()
  const s = data.value?.signatures.find(x => x.id === id)
  if (s !== undefined) askForLink(s)
}

/** The entry whose link is about to be sent, with the address. */
const link = ref<{ id: number, to: string } | null>(null)
function askForLink(s: SignatureSummary) {
  link.value = { id: s.id, to: s.linkSentTo ?? data.value?.customers.find(c => c.id === s.customerId)?.email ?? '' }
}
async function sendLink() {
  const { id, to } = link.value!
  if (await run(`link-${id}`, () => cockpitPost(`/api/erp/signatures/${id}/link`, { to })) === null) return
  link.value = null
  await refresh()
}
async function remove(s: SignatureSummary) {
  if (await run(`delete-${s.id}`, () => cockpitSend('DELETE', `/api/erp/signatures/${s.id}`)) !== null) await refresh()
}
const label = (s: SignatureSummary) => s.documentNumber ?? SIGNATURE_KINDS[s.kind]
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>Unterschriften</PageTitle>
    <p class="text-sm text-muted">
      Stundensätze, AGB und unterschriebene Angebote. Aufträge ohne Angebot (AU-…) stehen unter <NuxtLink to="/erp/orders" class="underline">Aufträge</NuxtLink>.
    </p>
    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Zustimmung einholen
        </h2>
      </template>
      <AgreementForm :data="data" :kinds="KINDS" :customer-id="customerQuery" @created="created" @customer="customerCreated" />
    </UCard>

    <UCard v-if="data.withdrawals.length > 0">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Widerrufe
        </h2>
      </template>
      <ul class="divide-y divide-default text-sm">
        <li v-for="w in data.withdrawals" :key="w.id" class="py-3">
          <p><strong class="text-highlighted">{{ w.contract }}</strong> · {{ w.name }}</p>
          <p class="text-xs text-muted">
            {{ w.email }}, {{ time(w.receivedAt) }}<span v-if="w.signatureId === null"> · ohne Link gesendet, bitte selbst zuordnen</span>
          </p>
          <p v-if="w.confirmedAt === null" class="text-xs text-error">
            Die Eingangsbestätigung ging nicht raus. Bitte bestätige den Eingang mit Datum und Uhrzeit per E-Mail.
          </p>
        </li>
      </ul>
    </UCard>

    <USelect v-if="data.signatures.length > 0" v-model="filter" :items="[{ value: ALL, label: 'Alle Kunden' }, ...customerItems]" aria-label="Nach Kunde filtern" class="w-full sm:w-72" />
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine Unterschriften.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="s in list" :key="s.id" class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div class="min-w-0">
            <p><strong class="text-highlighted">{{ label(s) }}</strong> · {{ s.customerName }}</p>
            <p v-if="s.signedAt" class="text-xs text-muted">
              {{ s.signerName }}, {{ time(s.signedAt) }}<span v-if="s.termsFuture"> · AGB auch für künftige Aufträge</span><span v-if="s.withdrawal"> · {{ s.earlyStart ? 'Beginn sofort erlaubt' : 'Beginn erst nach der Widerrufsfrist' }}</span><span v-if="s.channel === 'link'"> · per Link</span>
            </p>
            <p v-else class="text-xs text-warning">
              {{ s.linkSentAt ? `Link gesendet an ${s.linkSentTo}, gilt bis ${time(s.linkExpiresAt)}` : 'Noch nicht unterschrieben' }}
            </p>
            <p v-if="s.withdrawnAt" class="text-xs font-medium text-error">
              Widerrufen am {{ time(s.withdrawnAt) }}
            </p>
          </div>
          <div class="flex gap-1">
            <UButton v-if="s.signedAt" size="sm" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="openFile(`/api/erp/signatures/${s.id}/file?part=signed`)">
              PDF
            </UButton>
            <UButton v-if="s.signedAt" size="sm" color="neutral" variant="ghost" icon="i-lucide-send" :to="`/erp/sign?id=${s.id}`" aria-label="Kopie senden" />
            <template v-else>
              <UButton size="sm" icon="i-lucide-signature" :to="`/erp/sign?id=${s.id}`">
                Unterschreiben
              </UButton>
              <UButton v-if="s.kind !== 'document'" size="sm" color="neutral" variant="outline" icon="i-lucide-link" @click="askForLink(s)">
                {{ s.linkSentAt ? 'Neuer Link' : 'Link' }}
              </UButton>
              <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" aria-label="Verwerfen" :loading="busy === `delete-${s.id}`" @click="remove(s)" />
            </template>
          </div>
          <form v-if="link?.id === s.id" class="flex w-full flex-col gap-2 sm:flex-row" @submit.prevent="sendLink">
            <UInput v-model="link.to" type="email" required autofocus placeholder="kunde@example.org" aria-label="E-Mail für den Link" class="w-full sm:flex-1" />
            <UButton type="submit" icon="i-lucide-send" :loading="busy === `link-${s.id}`">
              Link senden
            </UButton>
            <UButton color="neutral" variant="ghost" @click="link = null">
              Abbrechen
            </UButton>
          </form>
        </li>
      </ul>
    </UCard>
  </div>
</template>
