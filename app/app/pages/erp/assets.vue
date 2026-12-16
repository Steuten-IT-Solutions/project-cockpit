<script setup lang="ts">
import { ASSET_METHODS, type Asset, type AssetForm, type AssetMethod, type AssetYear, type DepreciationTotals, emptyAssetForm, formFromInvoice } from '#shared/lib/assets'
import { day, euro } from '#shared/lib/erp'

// Fixed assets (Anlagenverzeichnis): things bought for the business that are written off over
// time instead of counting as an expense at once. This page lists a year's assets with what
// they add to the EÜR, offers the year's larger incoming invoices to take over, and adds an
// asset (from an invoice or brought in from private property). The computing is in
// shared/lib/assets.ts; the EÜR itself takes the totals from server/lib/erp/assets.ts.
useHead({ title: 'Anlagen · Cockpit' })

interface Candidate { id: number, supplierName: string, number: string, issueDate: string, netCents: number, grossCents: number, category: string, capitalizedCents: number, suggestion: AssetMethod | null }
interface Answer {
  depreciation: { year: number, assets: { asset: Asset, year: AssetYear }[], totals: DepreciationTotals, warnings: string[] }
  invoices: Record<string, { supplierName: string, number: string }>
  candidates: Candidate[]
  currentYear: number
  today: string
  smallBusiness: boolean
}

const year = ref<number | null>(null)
const { data } = await useFetch<Answer>('/api/erp/assets', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
const { busy } = useAction()
const yearItems = computed(() => {
  const current = data.value?.currentYear ?? new Date().getFullYear()
  return Array.from({ length: 4 }, (_, i) => current - i)
})
const selectedYear = computed({
  get: () => data.value?.depreciation.year ?? data.value?.currentYear ?? new Date().getFullYear(),
  set: (v: number) => { year.value = v },
})

/** The year's totals as rows for the EÜR; only the ones with a value. */
const totalRows = computed(() => {
  const t = data.value?.depreciation.totals
  if (!t) return []
  return [
    { label: 'Abschreibung (AfA) auf Gegenstände', value: t.tangibleCents },
    { label: 'Abschreibung (AfA) auf Software und Rechte', value: t.intangibleCents },
    { label: 'Geringwertige Wirtschaftsgüter (GWG), sofort abgeschrieben', value: t.gwgCents },
    { label: 'Auflösung Sammelposten', value: t.poolCents },
    { label: 'Restbuchwert abgegangener Anlagen (Ausgabe)', value: t.disposalBookCents },
    { label: 'Erlöse aus Verkauf oder Wert der Entnahme (Einnahme)', value: t.proceedsCents },
    { label: 'Private Nutzung (Entnahme, Einnahme)', value: t.privateUseCents },
  ].filter(r => r.value !== 0)
})

const invoiceText = (id: number | null) => {
  if (id === null) return null
  const i = data.value?.invoices[String(id)]
  return i ? `${i.supplierName} · ${i.number}` : `Eingangsrechnung ${id}`
}

// The form for a new asset: filled from an invoice, or empty for a contribution.
const form = ref<AssetForm>(emptyAssetForm())
const formOpen = ref(false)
const formError = ref<string | null>(null)
const formInvoice = ref<Candidate | null>(null)
function fromInvoice(c: Candidate) {
  formInvoice.value = c
  form.value = formFromInvoice(c, data.value?.smallBusiness ?? true)
  formError.value = null
  formOpen.value = true
}
function contribution() {
  formInvoice.value = null
  form.value = { ...emptyAssetForm(), origin: 'contribution', acquiredOn: data.value?.today ?? '' }
  formError.value = null
  formOpen.value = true
}
async function create() {
  formError.value = null
  busy.value = 'create'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/assets', { ...form.value })
    useNotice().ok(result.message)
    await navigateTo(`/erp/asset?id=${result.id}`)
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Anlagen {{ data.depreciation.year }}
      </PageTitle>
      <div class="flex gap-2">
        <UButton color="neutral" variant="outline" icon="i-lucide-house-plus" @click="contribution">
          Einlage aus Privatbesitz
        </UButton>
        <USelect v-model="selectedYear" :items="yearItems" class="w-28" aria-label="Jahr" />
      </div>
    </div>

    <p class="max-w-3xl text-sm text-muted">
      Was du für die Firma kaufst und länger als ein Jahr nutzt, zählt nicht einfach als Ausgabe, sondern wird abgeschrieben.
      Bis 250 € netto bleibt es eine normale Ausgabe. Bis 800 € netto kannst du es sofort ganz abschreiben (GWG). Computer, Monitore und Software
      darfst du in einem Jahr abschreiben. Alles andere verteilt sich über die Nutzungsdauer laut AfA-Tabelle. Eine Rechnung, die hier als Anlage steht,
      zählt in der EÜR nicht noch einmal als Ausgabe. Was du schon privat hattest und jetzt für die Firma nutzt, trägst du als Einlage ein.
    </p>

    <UAlert v-for="w in data.depreciation.warnings" :key="w" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="w" />

    <UCard v-if="formOpen" class="max-w-3xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ form.origin === 'contribution' ? 'Einlage aus Privatbesitz' : 'Neues Anlagegut' }}
        </h2>
      </template>
      <form class="space-y-3" @submit.prevent="create">
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" role="alert" />
        <p v-if="formInvoice && formInvoice.capitalizedCents > 0" class="text-sm text-muted">
          Aus dieser Rechnung stehen schon {{ euro(formInvoice.capitalizedCents) }} im Anlagenverzeichnis. Trag hier nur den Teil ein, der noch fehlt.
        </p>
        <p v-if="form.origin === 'contribution'" class="text-sm text-muted">
          Als Datum gilt der Tag, ab dem es der Firma dient. Als Wert zählt, was es dann noch wert war, höchstens der Kaufpreis abzüglich der Abschreibung seit dem Kauf, wenn der weniger als drei Jahre zurückliegt (§ 6 Abs. 1 Nr. 5 EStG).
        </p>
        <ErpAssetFields v-model="form" :small-business="data.smallBusiness" :invoice-label="formInvoice ? `${formInvoice.supplierName} · ${formInvoice.number}` : null" />
        <div class="flex gap-2">
          <UButton type="submit" :loading="busy === 'create'">
            Anlegen
          </UButton>
          <UButton color="neutral" variant="ghost" @click="formOpen = false">
            Abbrechen
          </UButton>
        </div>
      </form>
    </UCard>

    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Für die EÜR {{ data.depreciation.year }}
        </h2>
      </template>
      <p v-if="totalRows.length === 0" class="text-sm text-muted">
        In {{ data.depreciation.year }} gibt es keine Abschreibungen.
      </p>
      <table v-else class="w-full text-sm">
        <tbody>
          <tr v-for="r in totalRows" :key="r.label" class="border-t border-default first:border-t-0">
            <td class="py-1 pr-2">
              {{ r.label }}
            </td>
            <td class="py-1 text-right font-medium whitespace-nowrap text-highlighted">
              {{ euro(r.value) }}
            </td>
          </tr>
        </tbody>
      </table>
    </UCard>

    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Anlagenverzeichnis
        </h2>
      </template>
      <p v-if="data.depreciation.assets.length === 0" class="text-sm text-muted">
        Keine Anlagen in {{ data.depreciation.year }}.
      </p>
      <ul v-else class="divide-y divide-default text-sm">
        <li v-for="{ asset, year: y } in data.depreciation.assets" :key="asset.id" class="grid gap-1 py-2 sm:grid-cols-[1fr_auto] sm:items-center">
          <div class="min-w-0">
            <NuxtLink :to="`/erp/asset?id=${asset.id}`" class="font-medium text-highlighted hover:underline">
              {{ asset.name }}
            </NuxtLink>
            <p class="text-xs text-muted">
              {{ day(asset.acquiredOn) }} · {{ euro(asset.costCents) }} · {{ ASSET_METHODS[asset.method] }}
              <template v-if="asset.origin === 'contribution'">
                · Einlage
              </template>
              <template v-else-if="asset.incomingInvoiceId !== null">
                · {{ invoiceText(asset.incomingInvoiceId) }}
              </template>
              <template v-if="asset.disposedOn">
                · Abgang {{ day(asset.disposedOn) }}
              </template>
            </p>
          </div>
          <p class="text-left sm:text-right">
            <span class="text-muted">Abschreibung</span> {{ euro(y.depreciationCents) }}
            <span class="block text-xs text-muted">Restwert 31.12.: {{ euro(y.bookEndCents) }}</span>
          </p>
        </li>
      </ul>
    </UCard>

    <UCard v-if="data.candidates.length > 0">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Rechnungen über 250 € netto
        </h2>
      </template>
      <p class="mb-3 text-sm text-muted">
        Ist darin etwas, das du länger als ein Jahr nutzt (z. B. Laptop, Monitor, Möbel, gekaufte Software)? Dann nimm es ins Anlagenverzeichnis.
        Abos, Dienstleistungen und Verbrauchsmaterial bleiben normale Ausgaben.
      </p>
      <ul class="divide-y divide-default text-sm">
        <li v-for="c in data.candidates" :key="c.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
          <div class="min-w-0">
            <NuxtLink :to="`/erp/incoming-invoice?id=${c.id}`" class="font-medium text-highlighted hover:underline">
              {{ c.supplierName }} · {{ c.number }}
            </NuxtLink>
            <p class="text-xs text-muted">
              {{ day(c.issueDate) }} · netto {{ euro(c.netCents) }} · brutto {{ euro(c.grossCents) }}
              <template v-if="c.capitalizedCents > 0">
                · davon schon {{ euro(c.capitalizedCents) }} als Anlage
              </template>
            </p>
          </div>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-plus" @click="fromInvoice(c)">
            Als Anlage
          </UButton>
        </li>
      </ul>
    </UCard>
  </div>
</template>
