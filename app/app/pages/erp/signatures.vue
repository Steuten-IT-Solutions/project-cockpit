<script setup lang="ts">
import { day, euro, today, UNITS } from '#shared/lib/erp'
import { effectivePrice, priceFor } from '#shared/lib/prices'
import { appointmentLabel, articlePrice, contractName, RATE_SUBJECT, SIGNATURE_KINDS, type SignatureKind, standardPrice } from '#shared/lib/signatures'
import type { CatalogItem, ContractWithdrawal, Customer, SignatureSummary } from '#shared/types/erp'

// Signatures: the list, and the form for one without a quote (an hourly rate agreement, an order or
// only the terms). Signed on site on pages/erp/sign.vue, or confirmed by the customer on
// pages/bestaetigen.vue, behind a link sent by e-mail. ?customer= comes from the customer's page.
interface Page {
  signatures: SignatureSummary[]
  withdrawals: ContractWithdrawal[]
  customers: { id: number, name: string, kind: string, email: string | null, categoryId: number | null }[]
  catalog: CatalogItem[]
  termsDate: string | null
}
useHead({ title: 'Unterschriften · Cockpit' })
const route = useRoute()
const { data, refresh } = await useFetch<Page>('/api/erp/signatures')
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()
const { time } = useFormat()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')

const ALL = 'all'
const form = reactive({ customerId: typeof route.query.customer === 'string' ? route.query.customer : '', kind: 'rate' as Exclude<SignatureKind, 'document'>, subject: '', price: '', article: '' })
const filter = ref(form.customerId === '' ? ALL : form.customerId)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the select: added to the choices (without reloading the form) and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...data.value.customers] }
  form.customerId = String(c.id)
}
const customer = computed(() => data.value?.customers.find(c => String(c.id) === form.customerId) ?? null)
const list = computed(() => (data.value?.signatures ?? []).filter(s => filter.value === ALL || String(s.customerId) === filter.value))
/** The customer's agreement to the current terms for future orders, if there is one. */
const agreed = computed(() => data.value?.signatures.find(s => String(s.customerId) === form.customerId && s.signedAt !== null && s.termsFuture && s.termsDate === data.value?.termsDate) ?? null)

/** The hourly rate that holds for the customer: the newest agreement. */
const rate = computed(() => data.value?.signatures.find(s => String(s.customerId) === form.customerId && s.kind === 'rate' && s.signedAt !== null) ?? null)
// With an hourly rate the next thing is an order at that rate; without one, the agreement comes first.
watch([() => form.customerId, rate], () => {
  form.kind = rate.value === null ? 'rate' : 'job'
}, { immediate: true })
// The fields follow kind and customer, but never overwrite something typed.
/** The default article's price for the customer, as long as no hourly rate is agreed. */
const standard = computed(() => (customer.value === null || data.value === null || data.value === undefined ? null : standardPrice(data.value.catalog, customer.value, today('Europe/Berlin'))))
const filled = { subject: '', price: '' }
watch([() => form.kind, () => form.customerId], () => {
  const next = { subject: form.kind === 'rate' ? RATE_SUBJECT : '', price: form.kind === 'terms' ? '' : (form.kind === 'job' ? rate.value?.price : undefined) ?? standard.value?.price ?? '' }
  for (const field of ['subject', 'price'] as const) {
    if (form[field] === filled[field]) form[field] = next[field]
    filled[field] = next[field]
  }
}, { immediate: true })

const articleItems = computed(() => (data.value?.catalog ?? []).filter(a => form.kind !== 'rate' || a.unit === 'HUR').map(a => ({ value: String(a.id), label: a.name })))
function takeArticle(value: unknown) {
  const a = data.value?.catalog.find(c => String(c.id) === String(value))
  if (a === undefined) return
  const price = effectivePrice(a, a.prices ?? [], priceFor(form.customerId, data.value?.customers ?? []), today('Europe/Berlin'))
  const line = articlePrice({ ...a, unitPriceCents: price.unitPriceCents }, UNITS[a.unit] ?? a.unit, euro, customer.value?.kind === 'private')
  form.price = [form.price.trim(), line].filter(v => v !== '').join('\n')
  if (form.subject.trim() === '') form.subject = a.name
  // Ready for the next article.
  nextTick(() => { form.article = '' })
}

/** Stores what the customer is to agree to; then they sign here, or get the link. */
async function create(how: 'onsite' | 'link') {
  const result = await run(how, () => cockpitPost<{ id: number }>('/api/erp/signatures', { customerId: form.customerId, kind: form.kind, subject: form.subject, price: form.price }))
  if (result === null) return
  if (how === 'onsite') {
    await navigateTo(`/erp/sign?id=${result.id}`)
    return
  }
  await refresh()
  const s = data.value?.signatures.find(x => x.id === result.id)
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
const label = (s: SignatureSummary) => (s.documentNumber ?? (s.kind === 'job' ? contractName(s) : SIGNATURE_KINDS[s.kind]))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>Unterschriften</PageTitle>
    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Zustimmung einholen
        </h2>
      </template>
      <form class="space-y-4" @submit.prevent="create('onsite')">
        <div class="grid gap-3 md:grid-cols-2">
          <UFormField label="Kunde" required>
            <CustomerPicker v-model="form.customerId" :items="customerItems" @created="customerCreated" />
          </UFormField>
          <UFormField label="Was wird vereinbart?">
            <USelect v-model="form.kind" :items="[{ value: 'rate', label: 'Stundensatz (einmal je Kunde, mit AGB)' }, { value: 'job', label: 'Auftrag ohne Angebot' }, { value: 'terms', label: 'Nur AGB für künftige Aufträge' }]" class="w-full" />
          </UFormField>
        </div>
        <UAlert
v-if="rate" color="success" variant="subtle" icon="i-lucide-circle-check" :title="`Stundensatz vereinbart am ${time(rate.signedAt)}`" :ui="{ description: 'whitespace-pre-line' }"
          :description="`${rate.price}\n${customer?.kind === 'private' ? 'Leg für jeden neuen Einsatz einen Auftrag an: Privatkunden brauchen jedes Mal die Widerrufsbelehrung.' : 'Für weitere Einsätze brauchst du keine neue Zustimmung.'}`" />
        <UAlert v-if="agreed && !rate" color="success" variant="subtle" icon="i-lucide-circle-check" :title="`Die AGB (Stand: ${day(agreed.termsDate)}) sind mit diesem Kunden seit ${time(agreed.signedAt)} für künftige Aufträge vereinbart.`" />
        <template v-if="form.kind !== 'terms'">
          <UAlert v-if="standard?.source === 'uncategorized' && form.price === standard.price" color="warning" variant="subtle" icon="i-lucide-triangle-alert" title="Bitte prüfe den Preis" description="Dieser Kunde hat noch keine Kundenkategorie (z. B. „Privat“), deshalb steht hier dein Standardpreis ohne Kategorie." />
          <UFormField :label="form.kind === 'rate' ? 'Gilt für' : 'Leistung'" required>
            <UTextarea v-model="form.subject" :rows="3" :maxlength="2000" autoresize placeholder="z. B. Neuen Laptop einrichten, Daten vom alten Gerät übernehmen" class="w-full" />
          </UFormField>
          <UFormField :label="form.kind === 'rate' ? 'Stundensatz' : 'Preis'" required :help="form.kind === 'rate' ? 'Die Dauer musst du nicht angeben. „Artikel übernehmen“ trägt den Preis für diesen Kunden ein.' : 'Der Endpreis oder der Stundensatz. Die Dauer musst du nicht angeben. „Artikel übernehmen“ trägt den Preis für diesen Kunden ein.'">
            <UTextarea v-model="form.price" :rows="2" :maxlength="500" autoresize class="w-full" />
          </UFormField>
          <div v-if="articleItems.length > 0">
            <USelect v-model="form.article" :items="articleItems" placeholder="Artikel übernehmen …" aria-label="Artikel übernehmen" class="w-full md:w-80" @update:model-value="takeArticle" />
          </div>
        </template>
        <p v-if="customer?.kind === 'private' && form.kind === 'job'" class="text-xs text-muted">
          Vor Ort bekommen Privatkunden die Unterlagen vor der Unterschrift: mit ihrem Einverständnis per E-Mail, sonst ausgedruckt. Der Link schickt alles mit. Die Widerrufsbelehrung ist bei jedem neuen Auftrag nötig.
        </p>
        <div class="flex flex-wrap gap-2">
          <UButton type="submit" icon="i-lucide-signature" :disabled="form.customerId === ''" :loading="busy === 'onsite'">
            Vor Ort unterschreiben
          </UButton>
          <UButton icon="i-lucide-link" color="neutral" variant="outline" :disabled="form.customerId === ''" :loading="busy === 'link'" @click="create('link')">
            Per Link bestätigen lassen
          </UButton>
        </div>
        <p class="text-xs text-muted">
          Ein ausgestelltes Angebot oder einen Auftrag lässt du direkt auf seiner Seite unterschreiben.
        </p>
      </form>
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
            <p><strong class="text-highlighted">{{ label(s) }}</strong> · {{ s.customerName }}<span v-if="s.appointmentStart" class="text-muted"> · Termin {{ appointmentLabel(s.appointmentStart, s.appointmentAllDay, timezone) }}{{ s.appointmentCount > 1 ? ` und ${s.appointmentCount - 1} weitere` : '' }}</span></p>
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
