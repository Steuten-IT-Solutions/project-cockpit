<script setup lang="ts">
import { priceText, SUBSCRIPTION_INTERVALS, UNITS, VAT_RATES } from '#shared/lib/erp'
import type { CatalogItem } from '#shared/types/erp'

// One article (catalog item): its data, editable. ?id=new creates one; after saving, the page
// switches to the new article's address.
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
// A new article needs only the tax setting (small business: always 0 %), which the list has.
const { data, refresh, error } = await useFetch<{ item?: CatalogItem, smallBusiness: boolean }>(() => (isNew.value ? '/api/erp/catalog' : `/api/erp/catalog/${encodeURIComponent(id.value)}`))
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
  </div>
</template>
