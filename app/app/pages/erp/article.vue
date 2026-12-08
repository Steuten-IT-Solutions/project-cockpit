<script setup lang="ts">
import { day, euro, priceText, SUBSCRIPTION_INTERVALS, UNITS, VAT_RATES } from '#shared/lib/erp'
import { priceState } from '#shared/lib/prices'
import type { CatalogItem, CatalogPrice, Choice } from '#shared/types/erp'

// One article (catalog item): its data, editable. ?id=new creates one; after saving, the page
// switches to the new article's address.
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
// A new article needs only the tax setting (small business: always 0 %), which the list has.
// An existing article also brings its price list, the customers to choose from and today.
const { data, refresh, error } = await useFetch<{ item?: CatalogItem, smallBusiness: boolean, prices?: CatalogPrice[], customers?: Choice[], today?: string }>(() => (isNew.value ? '/api/erp/catalog' : `/api/erp/catalog/${encodeURIComponent(id.value)}`))
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Diesen Artikel gibt es nicht.', fatal: true })
}
const item = computed(() => (isNew.value ? null : data.value?.item ?? null))
useHead({ title: computed(() => `${item.value?.name ?? 'Neuer Artikel'} · Cockpit`) })
const { busy, run } = useAction()

const form = reactive({ name: '', description: '', unit: 'HUR', price: '', vatRate: 0, intervalMonths: 0 })
function fill() {
  const c = item.value
  Object.assign(form, {
    name: c?.name ?? '', description: c?.description ?? '', unit: c?.unit ?? 'HUR', price: c ? priceText(c.unitPriceCents) : '',
    vatRate: c?.vatRate ?? (data.value?.smallBusiness === false ? 19 : 0), intervalMonths: c?.intervalMonths ?? 0,
  })
}
fill()
watch(item, fill)
const unitItems = Object.entries(UNITS).map(([value, label]) => ({ value, label }))
// Rhythm for recurring invoices: choosing the article there sets the interval (0 = none).
const intervalItems = [{ value: 0, label: '– kein –' }, ...Object.entries(SUBSCRIPTION_INTERVALS).map(([value, label]) => ({ value: Number(value), label }))]
const vatItems = computed(() => (data.value?.smallBusiness !== false ? [0] : [...VAT_RATES]).map(r => ({ value: r, label: `${r} %` })))
const formError = ref<string | null>(null)

async function save() {
  formError.value = null
  busy.value = 'save'
  try {
    if (isNew.value) {
      const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/catalog', { ...form })
      useNotice().ok(result.message)
      await navigateTo(`/erp/article?id=${result.id}`, { replace: true })
    }
    else {
      const result = await cockpitSend<{ message: string }>('PUT', `/api/erp/catalog/${id.value}`, { ...form })
      useNotice().ok(result.message)
      await refresh()
    }
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}

// Price list: prices that replace the article's price for every customer or for one, optionally
// only from a start day and/or until an end day. Documents propose the price valid for their
// customer on their date (shared/lib/prices.ts); what is already written stays as it is.
const ALL = 'all'
const priceForm = reactive({ id: null as number | null, customerId: ALL, price: '', validFrom: '', validUntil: '', note: '' })
const priceFormOpen = ref(false)
const priceError = ref<string | null>(null)
const customerItems = computed(() => [{ value: ALL, label: 'Alle Kunden' }, ...(data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name }))])
const STATES = { active: { label: 'gilt', color: 'success' }, upcoming: { label: 'künftig', color: 'info' }, expired: { label: 'abgelaufen', color: 'neutral' } } as const
const prices = computed(() => (data.value?.prices ?? []).map((p) => {
  const state = priceState(p, data.value?.today ?? '')
  return { ...p, state: STATES[state], expired: state === 'expired' }
}))

function editPrice(p?: CatalogPrice) {
  priceError.value = null
  Object.assign(priceForm, {
    id: p?.id ?? null, customerId: p?.customerId != null ? String(p.customerId) : ALL, price: p ? priceText(p.unitPriceCents) : '',
    validFrom: p?.validFrom ?? '', validUntil: p?.validUntil ?? '', note: p?.note ?? '',
  })
  priceFormOpen.value = true
}

async function savePrice() {
  const c = item.value
  if (c === null) return
  priceError.value = null
  const body = { ...priceForm, customerId: priceForm.customerId === ALL ? null : Number(priceForm.customerId) }
  busy.value = 'price'
  try {
    const result = priceForm.id === null
      ? await cockpitSend<{ message: string }>('POST', `/api/erp/catalog/${c.id}/prices`, body)
      : await cockpitSend<{ message: string }>('PUT', `/api/erp/catalog/${c.id}/prices/${priceForm.id}`, body)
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
  if (await run(`delete-${p.id}`, () => cockpitSend('DELETE', `/api/erp/catalog/${c.id}/prices/${p.id}`)) !== null) await refresh()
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
      <form class="space-y-3" @submit.prevent="save">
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
        <p v-if="!isNew" class="text-xs text-muted">
          Änderungen gelten für neue Positionen; bestehende Rechnungen und Angebote bleiben unverändert.
        </p>
        <UButton type="submit" :loading="busy === 'save'">
          {{ isNew ? 'Anlegen' : 'Speichern' }}
        </UButton>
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
        Hier legst du abweichende Preise fest, für alle Kunden oder nur für einen, auf Wunsch mit Start- und Enddatum.
        Wenn du den Artikel in eine Rechnung, ein Angebot, einen Auftrag oder eine wiederkehrende Rechnung übernimmst,
        wird der Preis vorgeschlagen, der für diesen Kunden an diesem Tag gilt. Ein Kundenpreis geht vor einem Preis für alle Kunden;
        gilt keiner, bleibt es bei {{ euro(item.unitPriceCents) }}.
      </p>
      <p v-if="prices.length === 0" class="text-sm text-muted">
        Noch keine abweichenden Preise.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="p in prices" :key="p.id" class="flex flex-wrap items-center justify-between gap-2 py-2" :class="p.expired ? 'opacity-60' : ''">
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ p.customerName ?? 'Alle Kunden' }}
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
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`Preis für ${p.customerName ?? 'alle Kunden'} ändern`" @click="editPrice(p)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :loading="busy === `delete-${p.id}`" :aria-label="`Preis für ${p.customerName ?? 'alle Kunden'} löschen`" @click="deletePrice(p)" />
          </div>
        </li>
      </ul>

      <form v-if="priceFormOpen" class="mt-4 space-y-3 rounded-md border border-default p-3" @submit.prevent="savePrice">
        <UAlert v-if="priceError" color="error" variant="subtle" :title="priceError" role="alert" />
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField label="Kunde">
            <USelect v-model="priceForm.customerId" :items="customerItems" class="w-full" />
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
        <div class="flex gap-2">
          <UButton type="submit" :loading="busy === 'price'">
            {{ priceForm.id === null ? 'Preis hinzufügen' : 'Preis speichern' }}
          </UButton>
          <UButton color="neutral" variant="ghost" @click="priceFormOpen = false">
            Abbrechen
          </UButton>
        </div>
      </form>
    </UCard>
  </div>
</template>
