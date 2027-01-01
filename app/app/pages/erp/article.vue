<script setup lang="ts">
import { day, euro, priceText, SUBSCRIPTION_INTERVALS, UNITS, VAT_RATES } from '#shared/lib/erp'
import { priceState } from '#shared/lib/prices'
import type { CatalogItem, CatalogPrice, Choice, Customer } from '#shared/types/erp'

// One article (catalog item): its data, editable. ?id=new creates one ("Anlegen"); then the page
// switches to the new article's address, where every change is saved automatically.
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
// A new article needs only the tax setting (small business: always 0 %), which the list has.
// An existing article also brings its price list, the customers and categories to choose from and today.
const { data, refresh, error } = await useFetch<{ item?: CatalogItem, smallBusiness: boolean, prices?: CatalogPrice[], customers?: Choice[], categories?: Choice[], today?: string }>(() => (isNew.value ? '/api/erp/catalog' : `/api/erp/catalog/${encodeURIComponent(id.value)}`))
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Diesen Artikel gibt es nicht.', fatal: true })
}
const item = computed(() => (isNew.value ? null : data.value?.item ?? null))
useHead({ title: computed(() => `${item.value?.name ?? 'Neuer Artikel'} · Cockpit`) })
const { busy, run } = useAction()

const form = reactive({ name: '', description: '', unit: 'HUR', price: '', vatRate: 0, intervalMonths: 0, isDefault: false })
function fill() {
  const c = item.value
  Object.assign(form, {
    name: c?.name ?? '', description: c?.description ?? '', unit: c?.unit ?? 'HUR', price: c ? priceText(c.unitPriceCents) : '',
    vatRate: c?.vatRate ?? (data.value?.smallBusiness === false ? 19 : 0), intervalMonths: c?.intervalMonths ?? 0, isDefault: c?.isDefault ?? false,
  })
}
// Refilled only when another article is opened, not after each automatic save (see customer.vue).
watch(() => item.value?.id, () => {
  fill()
  auto.reset()
})
const unitItems = Object.entries(UNITS).map(([value, label]) => ({ value, label }))
// Rhythm for recurring invoices: choosing the article there sets the interval (0 = none).
const intervalItems = [{ value: 0, label: '– kein –' }, ...Object.entries(SUBSCRIPTION_INTERVALS).map(([value, label]) => ({ value: Number(value), label }))]
const vatItems = computed(() => (data.value?.smallBusiness !== false ? [0] : [...VAT_RATES]).map(r => ({ value: r, label: `${r} %` })))
const formError = ref<string | null>(null)

// An existing article saves itself shortly after each change (no button).
fill()
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/catalog/${id.value}`, { ...form })
  },
  saved: refresh,
  enabled: () => !isNew.value && item.value !== null,
})

// A new article is created with the "Anlegen" button; from then on it saves itself.
async function create() {
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/catalog', { ...form })
    useNotice().ok(result.message)
    await navigateTo(`/erp/article?id=${result.id}`, { replace: true })
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
function submit() {
  if (isNew.value) void create()
  else void auto.flush()
}

// Price list: prices that replace the article's price for every customer, a customer category or
// one customer, optionally only from a start day and/or until an end day. Documents propose the price valid for their
// customer on their date (shared/lib/prices.ts); what is already written stays as it is.
const ALL = 'all'
// target: whom the price is for, one select for both kinds: ALL, 'category-<id>' or 'customer-<id>'.
const priceForm = reactive({ id: null as number | null, target: ALL, price: '', validFrom: '', validUntil: '', note: '' })
const priceFormOpen = ref(false)
const priceError = ref<string | null>(null)
const targetItems = computed(() => [
  { value: ALL, label: 'Alle Kunden' },
  ...(data.value?.categories ?? []).map(c => ({ value: `category-${c.id}`, label: `Kategorie: ${c.name}` })),
  ...(data.value?.customers ?? []).map(c => ({ value: `customer-${c.id}`, label: c.name })),
])
/** A customer just created in the select: added to the choices and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...(data.value.customers ?? [])] }
  priceForm.target = `customer-${c.id}`
}
/** Whom an entry applies to, as shown in the list. */
function targetLabel(p: CatalogPrice): string {
  if (p.customerName !== null) return p.customerName
  if (p.categoryName !== null) return `Kategorie ${p.categoryName}`
  return 'Alle Kunden'
}
function targetOf(p: CatalogPrice): string {
  if (p.customerId !== null) return `customer-${p.customerId}`
  if (p.categoryId !== null) return `category-${p.categoryId}`
  return ALL
}
const STATES = { active: { label: 'gilt', color: 'success' }, upcoming: { label: 'künftig', color: 'info' }, expired: { label: 'abgelaufen', color: 'neutral' } } as const
const prices = computed(() => (data.value?.prices ?? []).map((p) => {
  const state = priceState(p, data.value?.today ?? '')
  return { ...p, state: STATES[state], expired: state === 'expired' }
}))

function priceBody() {
  const idOf = (kind: string) => (priceForm.target.startsWith(`${kind}-`) ? Number(priceForm.target.slice(kind.length + 1)) : null)
  const { target: _, ...rest } = priceForm
  return { ...rest, customerId: idOf('customer'), categoryId: idOf('category') }
}
// An existing price saves itself after each change, like the article; a new one has a button.
const priceAuto = useAutoSave({
  values: () => ({ ...priceForm }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/catalog/${item.value?.id}/prices/${priceForm.id}`, priceBody())
  },
  saved: refresh,
  enabled: () => priceFormOpen.value && priceForm.id !== null && item.value !== null,
})

async function editPrice(p?: CatalogPrice) {
  // Save the price open so far before showing another one.
  if (!await priceAuto.flush()) return
  priceError.value = null
  Object.assign(priceForm, {
    id: p?.id ?? null, target: p ? targetOf(p) : ALL, price: p ? priceText(p.unitPriceCents) : '',
    validFrom: p?.validFrom ?? '', validUntil: p?.validUntil ?? '', note: p?.note ?? '',
  })
  priceAuto.reset()
  priceFormOpen.value = true
}
async function closePrice() {
  if (await priceAuto.flush()) priceFormOpen.value = false
}

async function addPrice() {
  const c = item.value
  if (c === null) return
  if (priceForm.id !== null) {
    await priceAuto.flush()
    return
  }
  priceError.value = null
  busy.value = 'price'
  try {
    const result = await cockpitSend<{ message: string }>('POST', `/api/erp/catalog/${c.id}/prices`, priceBody())
    useNotice().ok(result.message)
    priceFormOpen.value = false
    await refresh()
  }
  catch (e) {
    priceError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}

async function deletePrice(p: CatalogPrice) {
  const c = item.value
  if (c === null) return
  if (await run(`delete-${p.id}`, () => cockpitSend('DELETE', `/api/erp/catalog/${c.id}/prices/${p.id}`)) !== null) {
    // The deleted price can no longer be saved: close it if it was open.
    if (priceForm.id === p.id) {
      priceAuto.reset()
      priceFormOpen.value = false
    }
    await refresh()
  }
}

async function archive() {
  const c = item.value
  if (c === null) return
  if (await run('archive', () => cockpitPost(`/api/erp/catalog/${c.id}/archive`, { archived: !c.archived })) !== null) await refresh()
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div>
      <UButton to="/erp/articles" color="neutral" variant="link" icon="i-lucide-arrow-left" class="-ml-2.5">
        Artikel
      </UButton>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <PageTitle>
        {{ item?.name ?? 'Neuer Artikel' }}
        <UBadge v-if="item?.archived" color="neutral" variant="subtle" label="archiviert" class="ml-2 align-middle" />
      </PageTitle>
      <UButton v-if="item" color="neutral" variant="ghost" :icon="item.archived ? 'i-lucide-archive-restore' : 'i-lucide-archive'" :loading="busy === 'archive'" @click="archive">
        {{ item.archived ? 'Aktivieren' : 'Archivieren' }}
      </UButton>
    </div>
    <UCard class="max-w-2xl">
      <UAlert v-if="formError" color="error" variant="subtle" :title="formError" class="mb-4" role="alert" />
      <form class="space-y-3" @submit.prevent="submit">
        <UFormField label="Bezeichnung" required>
          <UInput v-model="form.name" :maxlength="150" class="w-full" />
        </UFormField>
        <UFormField label="Beschreibung" hint="optional">
          <UTextarea v-model="form.description" :maxlength="500" :rows="3" autoresize class="w-full" />
        </UFormField>
        <div class="grid grid-cols-3 gap-3">
          <UFormField label="Preis (€)" required>
            <UInput v-model="form.price" inputmode="decimal" placeholder="90,00" class="w-full" />
          </UFormField>
          <UFormField label="Einheit">
            <USelect v-model="form.unit" :items="unitItems" class="w-full" />
          </UFormField>
          <UFormField label="USt.">
            <USelect v-model="form.vatRate" :items="vatItems" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Rhythmus" hint="optional, für wiederkehrende Rechnungen wie „Wartung jährlich“">
          <USelect v-model="form.intervalMonths" :items="intervalItems" class="w-full sm:w-60" />
        </UFormField>
        <USwitch v-model="form.isDefault" label="Standardartikel" description="Sein Preis für den jeweiligen Kunden wird in Aufträgen zu Terminen und bei Unterschriften vorgeschlagen. Es gibt nur einen." />
        <p v-if="!isNew" class="text-xs text-muted">
          Änderungen gelten für neue Positionen; bestehende Rechnungen und Angebote bleiben unverändert.
        </p>
        <UButton v-if="isNew" type="submit" :loading="busy === 'save'">
          Anlegen
        </UButton>
        <AutoSaveStatus v-else :auto="auto" />
      </form>
    </UCard>

    <UCard v-if="item" class="max-w-2xl">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold text-highlighted">
            Preisliste
          </h2>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-plus" @click="editPrice()">
            Preis
          </UButton>
        </div>
      </template>
      <p class="mb-3 text-sm text-muted">
        Hier legst du abweichende Preise fest, für alle Kunden, für eine Kundenkategorie (z. B. „Privat“) oder nur für einen Kunden, auf Wunsch mit Start- und Enddatum.
        Wenn du den Artikel in eine Rechnung, ein Angebot, einen Auftrag oder eine wiederkehrende Rechnung übernimmst,
        wird der Preis vorgeschlagen, der für diesen Kunden an diesem Tag gilt. Ein Kundenpreis geht vor einem Kategoriepreis, der vor einem Preis für alle Kunden;
        gilt keiner, bleibt es bei {{ euro(item.unitPriceCents) }}.
      </p>
      <p v-if="prices.length === 0" class="text-sm text-muted">
        Noch keine abweichenden Preise.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="p in prices" :key="p.id" class="flex flex-wrap items-center justify-between gap-2 py-2" :class="p.expired ? 'opacity-60' : ''">
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ targetLabel(p) }}
              <UBadge :color="p.state.color" variant="subtle" :label="p.state.label" class="ml-1 align-middle" />
            </p>
            <p class="text-xs text-muted">
              {{ p.validFrom ? `ab ${day(p.validFrom)}` : 'ohne Start' }} · {{ p.validUntil ? `bis ${day(p.validUntil)}` : 'ohne Ende' }}<template v-if="p.note">
                · {{ p.note }}
              </template>
            </p>
          </div>
          <div class="flex items-center gap-1">
            <strong class="mr-2 tabular-nums">{{ euro(p.unitPriceCents) }}</strong>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`Preis für ${targetLabel(p)} ändern`" @click="editPrice(p)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :loading="busy === `delete-${p.id}`" :aria-label="`Preis für ${targetLabel(p)} löschen`" @click="deletePrice(p)" />
          </div>
        </li>
      </ul>

      <form v-if="priceFormOpen" class="mt-4 space-y-3 rounded-md border border-default p-3" @submit.prevent="addPrice">
        <UAlert v-if="priceError" color="error" variant="subtle" :title="priceError" role="alert" />
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField label="Gilt für">
            <CustomerPicker v-model="priceForm.target" :items="targetItems" @created="customerCreated" />
            <template #help>
              <NuxtLink to="/erp/customer-categories" class="underline">
                Kundenkategorien verwalten
              </NuxtLink>
            </template>
          </UFormField>
          <UFormField label="Preis (€)" required>
            <UInput v-model="priceForm.price" inputmode="decimal" placeholder="90,00" class="w-full" />
          </UFormField>
          <UFormField label="Gültig ab" hint="optional">
            <UInput v-model="priceForm.validFrom" type="date" class="w-full" />
          </UFormField>
          <UFormField label="Gültig bis" hint="optional">
            <UInput v-model="priceForm.validUntil" type="date" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Notiz" hint="optional, nur für dich">
          <UInput v-model="priceForm.note" :maxlength="255" class="w-full" />
        </UFormField>
        <div v-if="priceForm.id === null" class="flex gap-2">
          <UButton type="submit" :loading="busy === 'price'">
            Preis hinzufügen
          </UButton>
          <UButton color="neutral" variant="ghost" @click="priceFormOpen = false">
            Abbrechen
          </UButton>
        </div>
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <AutoSaveStatus :auto="priceAuto" />
          <UButton color="neutral" variant="outline" @click="closePrice">
            Fertig
          </UButton>
        </div>
      </form>
    </UCard>
  </div>
</template>
