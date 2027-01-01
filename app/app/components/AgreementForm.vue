<script setup lang="ts">
import { day, euro, today, UNITS } from '#shared/lib/erp'
import { effectivePrice, priceFor } from '#shared/lib/prices'
import { articlePrice, RATE_SUBJECT, type SignatureKind, standardPrice } from '#shared/lib/signatures'
import type { Customer, SignaturePage } from '#shared/types/erp'

// The form for what a customer agrees to without a quote: an order (pages/erp/order.vue), an hourly
// rate agreement or only the terms (pages/erp/signatures.vue). Signed right away on
// pages/erp/sign.vue, or the page sends a link after "created".
type Kind = Exclude<SignatureKind, 'document'>
const props = defineProps<{ data: SignaturePage, kinds: { value: Kind, label: string }[], customerId: string }>()
const emit = defineEmits<{ created: [id: number], customer: [customer: Customer] }>()
const { busy, run } = useAction()
const { time } = useFormat()
const form = reactive({ customerId: props.customerId, kind: props.kinds[0]!.value, subject: '', price: '', article: '' })
const customerItems = computed(() => props.data.customers.map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the select: the page adds it to the choices, here it is chosen. */
function customerCreated(c: Customer) {
  emit('customer', c)
  form.customerId = String(c.id)
}
const customer = computed(() => props.data.customers.find(c => String(c.id) === form.customerId) ?? null)
/** The customer's agreement to the current terms for future orders, if there is one. */
const agreed = computed(() => props.data.signatures.find(s => String(s.customerId) === form.customerId && s.signedAt !== null && s.termsFuture && s.termsDate === props.data.termsDate) ?? null)

/** The hourly rate that holds for the customer: the newest agreement. */
const rate = computed(() => props.data.signatures.find(s => String(s.customerId) === form.customerId && s.kind === 'rate' && s.signedAt !== null) ?? null)
// The fields follow kind and customer, but never overwrite something typed.
/** The default article's price for the customer, as long as no hourly rate is agreed. */
const standard = computed(() => (customer.value === null ? null : standardPrice(props.data.catalog, customer.value, today('Europe/Berlin'))))
const filled = { subject: '', price: '' }
watch([() => form.kind, () => form.customerId], () => {
  const next = { subject: form.kind === 'rate' ? RATE_SUBJECT : '', price: form.kind === 'terms' ? '' : (form.kind === 'job' ? rate.value?.price : undefined) ?? standard.value?.price ?? '' }
  for (const field of ['subject', 'price'] as const) {
    if (form[field] === filled[field]) form[field] = next[field]
    filled[field] = next[field]
  }
}, { immediate: true })

const articleItems = computed(() => props.data.catalog.filter(a => form.kind !== 'rate' || a.unit === 'HUR').map(a => ({ value: String(a.id), label: a.name })))
function takeArticle(value: unknown) {
  const a = props.data.catalog.find(c => String(c.id) === String(value))
  if (a === undefined) return
  const price = effectivePrice(a, a.prices ?? [], priceFor(form.customerId, props.data.customers), today('Europe/Berlin'))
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
  if (how === 'onsite') await navigateTo(`/erp/sign?id=${result.id}`)
  else emit('created', result.id)
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="create('onsite')">
    <div class="grid gap-3 md:grid-cols-2">
      <UFormField label="Kunde" required>
        <CustomerPicker v-model="form.customerId" :items="customerItems" @created="customerCreated" />
      </UFormField>
      <UFormField v-if="kinds.length > 1" label="Was wird vereinbart?">
        <USelect v-model="form.kind" :items="kinds" value-key="value" class="w-full" />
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
    <p v-if="form.kind !== 'job'" class="text-xs text-muted">
      Ein ausgestelltes Angebot oder eine Auftragsbestätigung lässt du direkt auf seiner Seite unterschreiben.
    </p>
  </form>
</template>
