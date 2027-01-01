<script setup lang="ts">
import { day, euro, lineNet, parsePercent, percentText, priceText, quantity, today, UNITS } from '#shared/lib/erp'
import { effectivePrice, PRICE_HINTS, priceFor } from '#shared/lib/prices'
import type { CatalogItem, Choice, Customer, TimeEntry } from '#shared/types/erp'
import { clockDuration, hoursFromClock, prefillFromQuery } from '#shared/lib/workTime'

// Time and services to bill later. Tick the open entries of one customer and turn them
// into a draft invoice.
useHead({ title: 'Zeiten · Cockpit' })
interface Page {
  entries: TimeEntry[]
  orders: (Choice & { customerId: number })[]
  customers: (Choice & { projectId: number | null, categoryId: number | null })[]
  projects: Choice[]
  catalog: CatalogItem[]
  smallBusiness: boolean
  today: string
}
const { data, refresh } = await useFetch<Page>('/api/erp/time')
const { busy, run } = useAction()

const NONE = 'none'
const empty = () => ({ workDate: data.value?.today ?? '', customerId: '', projectId: NONE, orderId: NONE, articleId: '', description: '', startTime: '', endTime: '', quantity: '1', unit: 'HUR', price: '', discount: '', discountReason: '', vatRate: data.value?.smallBusiness === false ? 19 : 0 })
const form = reactive(empty())
/**
 * After saving, the next entry keeps date, customer, project and price: usually the same day's
 * work, with the same article. It starts when the last one ended.
 */
function next() {
  Object.assign(form, { ...empty(), workDate: form.workDate, customerId: form.customerId, projectId: form.projectId, price: form.price, articleId: form.articleId, startTime: form.endTime })
  editId.value = null
  legacy.value = false
}
const editId = ref<number | null>(null)
const error = ref<string | null>(null)
// Hours are entered as start and end; the server computes the hours to the minute
// (shared/lib/workTime.ts). Entries recorded before that have no times: they keep their typed
// hours until start and end are filled in.
const legacy = ref(false)
const byClock = computed(() => form.unit === 'HUR')
// The reason field appears only with a discount; without one the server stores no reason.
const hasDiscount = computed(() => (parsePercent(form.discount) ?? 0) > 0)
const clock = computed(() => {
  if (form.startTime === '' || form.endTime === '') return null
  const result = hoursFromClock(form.startTime, form.endTime)
  return typeof result === 'string' ? { error: result } : result
})

const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the select: added to the choices (without reloading the form) and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...data.value.customers] }
  form.customerId = String(c.id)
}
const projectItems = computed(() => [{ value: NONE, label: '– kein Projekt –' }, ...(data.value?.projects ?? []).map(p => ({ value: String(p.id), label: p.name }))])
const orderItems = computed(() => [{ value: NONE, label: '– kein Auftrag –' }, ...(data.value?.orders ?? []).filter(o => String(o.customerId) === form.customerId).map(o => ({ value: String(o.id), label: o.name }))])
const unitItems = Object.entries(UNITS).map(([value, label]) => ({ value, label }))
// An article's price comes from its price list (shared/lib/prices.ts), like on invoices:
// customer price > category price > price for all > article price, for the day of the work.
function priceOf(item: CatalogItem) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(form.workDate) ? form.workDate : today('Europe/Berlin')
  return effectivePrice(item, item.prices ?? [], priceFor(form.customerId, data.value?.customers ?? []), date)
}
const catalogItems = computed(() => (data.value?.catalog ?? []).map((c) => {
  const price = priceOf(c)
  return { value: c.id, label: `${c.name} · ${euro(price.unitPriceCents)}${PRICE_HINTS[price.source]}` }
}))
const pick = ref<number | undefined>(undefined)
// The article stays with the entry: on the invoice its name is the position and the text
// below it says what was done.
const articleName = computed(() => data.value?.catalog.find(c => String(c.id) === form.articleId)?.name ?? null)
function dropArticle() {
  form.articleId = ''
  article.value = null
}
// The article taken last and the price it proposed. If customer or date change afterwards
// (e.g. the article was picked before the customer), the price follows, unless it was typed over.
const article = ref<{ item: CatalogItem, price: string } | null>(null)
watch(pick, (id) => {
  const item = data.value?.catalog.find(c => c.id === id)
  if (item) {
    const price = priceText(priceOf(item).unitPriceCents)
    Object.assign(form, { articleId: String(item.id), unit: item.unit, price, vatRate: data.value?.smallBusiness ? 0 : item.vatRate })
    article.value = { item, price }
    pick.value = undefined
  }
})
watch(() => [form.customerId, form.workDate], () => {
  if (article.value === null || form.price !== article.value.price) return
  const price = priceText(priceOf(article.value.item).unitPriceCents)
  form.price = price
  article.value = { ...article.value, price }
})
watch(() => form.customerId, (value) => {
  const customer = data.value?.customers.find(c => String(c.id) === value)
  if (customer?.projectId != null && form.projectId === NONE) form.projectId = String(customer.projectId)
})

function payload() {
  // Hours come from start and end; only an older entry without times still sends its quantity.
  const quantity = byClock.value && !legacy.value ? '' : form.quantity
  return { ...form, quantity, projectId: form.projectId === NONE ? '' : form.projectId, orderId: form.orderId === NONE ? '' : form.orderId }
}
// An entry being edited saves itself shortly after each change; a new one has the "Erfassen" button.
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/time/${editId.value}`, payload())
  },
  saved: refresh,
  enabled: () => editId.value !== null,
})
async function create() {
  if (editId.value !== null) {
    await auto.flush()
    return
  }
  error.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ message: string }>('POST', '/api/erp/time', payload())
    useNotice().ok(result.message)
    next()
    await refresh()
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
/** "Fertig": saves what is still open and goes back to a new entry. */
async function done() {
  if (!await auto.flush()) return
  next()
  auto.reset()
}
async function edit(e: TimeEntry) {
  // Save the entry open so far before showing another.
  if (!await auto.flush()) return
  error.value = null
  Object.assign(form, {
    workDate: e.workDate, customerId: String(e.customerId), projectId: e.projectId !== null ? String(e.projectId) : NONE,
    orderId: e.orderId !== null ? String(e.orderId) : NONE, articleId: e.articleId !== null ? String(e.articleId) : '', description: e.description, startTime: e.startTime ?? '', endTime: e.endTime ?? '', quantity: quantity(e.quantityMilli),
    unit: e.unit, price: priceText(e.unitPriceCents), discount: percentText(e.discountBp), discountReason: e.discountReason ?? '', vatRate: e.vatRate,
  })
  // A stored entry keeps its price; only a newly picked article proposes one.
  article.value = null
  legacy.value = e.unit === 'HUR' && e.startTime === null
  editId.value = e.id
  auto.reset()
  document.getElementById('time-form')?.scrollIntoView({ behavior: 'smooth' })
}
// The global search links here with ?edit=<id>.
useEditFromQuery(() => data.value?.entries, edit)
// The stopwatch widget on the phone links here with
// ?date=…&start=…&end=…: the new entry starts with these, customer and article are picked here.
const route = useRoute()
const prefill = prefillFromQuery(route.query)
if (Object.keys(prefill).length > 0 && route.query.edit === undefined) {
  Object.assign(form, prefill)
  onMounted(() => document.getElementById('time-form')?.scrollIntoView())
}

async function remove(e: TimeEntry) {
  if (await run(`delete-${e.id}`, () => cockpitSend('DELETE', `/api/erp/time/${e.id}`)) !== null) {
    // The deleted entry can no longer be saved: back to a new one if it was open.
    if (editId.value === e.id) {
      next()
      auto.reset()
    }
    await refresh()
  }
}

const open = computed(() => (data.value?.entries ?? []).filter(e => e.invoiceId === null))
const billed = computed(() => (data.value?.entries ?? []).filter(e => e.invoiceId !== null))
const selected = ref<number[]>([])
const selectedEntries = computed(() => open.value.filter(e => selected.value.includes(e.id)))
const selectedSum = computed(() => selectedEntries.value.reduce((s, e) => s + lineNet(e), 0))
function toggle(id: number, on: boolean) {
  selected.value = on ? [...selected.value, id] : selected.value.filter(v => v !== id)
}
async function bill() {
  const result = await run('bill', () => cockpitPost<{ invoiceId: number, message: string }>('/api/erp/time/bill', { ids: selected.value }))
  if (result !== null) await navigateTo(`/erp/invoice?id=${result.invoiceId}`)
}
const hours = (list: TimeEntry[]) => quantity(list.filter(e => e.unit === 'HUR').reduce((s, e) => s + e.quantityMilli, 0))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Zeiten und Leistungen
    </PageTitle>
    <UCard id="time-form">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ editId !== null ? 'Eintrag bearbeiten' : 'Erfassen' }}
        </h2>
      </template>
      <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mb-4" role="alert" />
      <form class="space-y-3" @submit.prevent="create">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <UFormField label="Datum" required>
            <UInput v-model="form.workDate" type="date" class="w-full" />
          </UFormField>
          <UFormField label="Kunde" required>
            <CustomerPicker v-model="form.customerId" :items="customerItems" @created="customerCreated" />
          </UFormField>
          <UFormField label="Projekt">
            <USelect v-model="form.projectId" :items="projectItems" class="w-full" />
          </UFormField>
          <UFormField label="Auftrag">
            <USelect v-model="form.orderId" :items="orderItems" class="w-full" />
          </UFormField>
        </div>
        <!-- Own full-width row: article names and prices are long and must stay readable on phones. -->
        <UFormField v-if="catalogItems.length > 0" label="Artikel" help="Steht als Position auf der Rechnung und setzt Einheit, Preis und Steuersatz.">
          <USelect v-model="pick" :items="catalogItems" :placeholder="articleName ?? 'Artikel wählen …'" :ui="ARTICLE_PICKER_UI" class="w-full" />
        </UFormField>
        <div v-if="articleName" class="flex flex-wrap items-center gap-2 text-sm">
          <UBadge color="primary" variant="subtle" icon="i-lucide-package">
            {{ articleName }}
          </UBadge>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" @click="dropArticle">
            Ohne Artikel
          </UButton>
        </div>
        <UFormField label="Was hast du gemacht?" :required="!articleName" :help="articleName ? 'Steht auf der Rechnung unter dem Artikel.' : 'Die erste Zeile wird zur Bezeichnung der Rechnungsposition.'">
          <UTextarea v-model="form.description" :rows="2" :maxlength="500" autoresize class="w-full" />
        </UFormField>
        <div v-if="byClock" class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <UFormField label="Beginn" :required="!legacy">
            <UInput v-model="form.startTime" type="time" class="w-full" />
          </UFormField>
          <UFormField label="Ende" :required="!legacy">
            <UInput v-model="form.endTime" type="time" class="w-full" />
          </UFormField>
          <div class="col-span-2 self-end pb-1 text-sm" aria-live="polite">
            <span v-if="clock === null && legacy" class="text-muted">Bisher {{ form.quantity }} Std. ohne Uhrzeiten erfasst.</span>
            <span v-else-if="clock === null" class="text-muted">Wird auf die Minute genau berechnet.</span>
            <span v-else-if="'error' in clock" class="text-error">{{ clock.error }}</span>
            <span v-else><strong>{{ quantity(clock.quantityMilli) }} Std.</strong> <span class="text-muted">(gearbeitet {{ clockDuration(clock.minutes) }} Std.)</span></span>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
          <UFormField v-if="!byClock" label="Menge">
            <UInput v-model="form.quantity" inputmode="decimal" class="w-full" />
          </UFormField>
          <UFormField label="Einheit">
            <USelect v-model="form.unit" :items="unitItems" class="w-full" />
          </UFormField>
          <UFormField label="Preis (€)">
            <UInput v-model="form.price" inputmode="decimal" placeholder="90,00" class="w-full" />
          </UFormField>
          <UFormField label="Rabatt (%)">
            <UInput v-model="form.discount" inputmode="decimal" placeholder="0" class="w-full" />
          </UFormField>
          <UFormField v-if="!data.smallBusiness" label="USt. (%)">
            <UInput v-model.number="form.vatRate" type="number" class="w-full" />
          </UFormField>
        </div>
        <UFormField v-if="hasDiscount" label="Grund für den Rabatt" hint="optional, steht auf der Rechnung">
          <UInput v-model="form.discountReason" :maxlength="100" placeholder="z. B. Treuerabatt" class="w-full" />
        </UFormField>
        <UButton v-if="editId === null" type="submit" :loading="busy === 'save'">
          Erfassen
        </UButton>
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <AutoSaveStatus :auto="auto" />
          <UButton color="neutral" variant="outline" @click="done">
            Fertig
          </UButton>
        </div>
      </form>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold text-highlighted">
            Offen ({{ hours(open) }} Std.)
          </h2>
          <UButton :disabled="selected.length === 0" icon="i-lucide-receipt" :loading="busy === 'bill'" @click="bill">
            {{ selected.length === 0 ? 'Auswählen und abrechnen' : `${selected.length} abrechnen (${euro(selectedSum)} netto)` }}
          </UButton>
        </div>
      </template>
      <p class="mb-2 text-xs text-muted">
        Am 1. jedes Monats ab 6 Uhr wird alles bis Ende des Vormonats automatisch abgerechnet: ein Rechnungsentwurf je Kunde, den du prüfst und versendest.
      </p>
      <p v-if="open.length === 0" class="text-sm text-muted">
        Nichts offen.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="e in open" :key="e.id" class="flex flex-wrap items-start gap-3 py-2">
          <UCheckbox :model-value="selected.includes(e.id)" :aria-label="`${e.articleName ?? e.description} auswählen`" @update:model-value="toggle(e.id, $event === true)" />
          <div class="min-w-0 flex-1 text-sm">
            <strong>{{ day(e.workDate) }}</strong> · {{ e.customerName }}<span v-if="e.orderNumber" class="text-muted"> · {{ e.orderNumber }}</span>
            <p v-if="e.articleName" class="font-medium">
              {{ e.articleName }}
            </p>
            <p class="whitespace-pre-line">
              {{ e.description }}
            </p>
            <p class="text-xs text-muted">
              <span v-if="e.startTime && e.endTime">{{ e.startTime }}–{{ e.endTime }} Uhr · </span>{{ quantity(e.quantityMilli) }} {{ UNITS[e.unit] }} × {{ euro(e.unitPriceCents) }}<span v-if="e.discountBp > 0"> − {{ percentText(e.discountBp) }} %<template v-if="e.discountReason"> ({{ e.discountReason }})</template></span> = {{ euro(lineNet(e)) }}
            </p>
          </div>
          <div class="flex gap-2">
            <UButton size="xs" color="neutral" variant="outline" @click="edit(e)">
              Bearbeiten
            </UButton>
            <UButton size="xs" color="neutral" variant="ghost" :loading="busy === `delete-${e.id}`" @click="remove(e)">
              Löschen
            </UButton>
          </div>
        </li>
      </ul>
    </UCard>

    <UCard v-if="billed.length > 0">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Abgerechnet (letzte 12 Monate)
        </h2>
      </template>
      <ul class="divide-y divide-default text-sm">
        <li v-for="e in billed" :key="e.id" class="flex flex-wrap justify-between gap-2 py-1">
          <span>{{ day(e.workDate) }} · {{ e.customerName }} · {{ e.articleName ?? e.description.split('\n')[0] }}</span>
          <NuxtLink :to="`/erp/invoice?id=${e.invoiceId}`" class="text-muted underline">
            {{ e.invoiceNumber ?? 'Entwurf' }}
          </NuxtLink>
        </li>
      </ul>
    </UCard>
  </div>
</template>
