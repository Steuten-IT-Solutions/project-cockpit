<script setup lang="ts">
import { parseAmount } from '#shared/lib/costs'
import { euro, type Line, lineFromForm, type LineForm, lineNet, parsePercent, parseQuantity, priceText, today, totals, UNITS, VAT_RATES } from '#shared/lib/erp'
import { effectivePrice, PRICE_HINTS, priceFor } from '#shared/lib/prices'
import type { CatalogItem } from '#shared/types/erp'

// The positions of an invoice, quote, order or recurring invoice. The totals are
// computed here with the same rules as on the server (shared/lib/erp.ts), so what
// is shown while typing is what will be printed.
const lines = defineModel<LineForm[]>({ required: true })
// periods: show the service period of each line (invoices only; quotes, orders and recurring
// invoices do not store one, the recurring invoice sets it when it creates the draft).
// customerId and day choose the article's price from its price list (shared/lib/prices.ts):
// the customer of the document (empty: none yet) and its date (empty: today); customers give
// each customer's category for category prices.
const props = defineProps<{
  catalog: CatalogItem[], smallBusiness: boolean, periods?: boolean, customerId?: number | string | null, day?: string | null
  customers?: { id: number, categoryId?: number | null }[]
}>()
// The recurring invoice takes the article's rhythm from this.
const emit = defineEmits<{ picked: [item: CatalogItem] }>()

const unitItems = Object.entries(UNITS).map(([value, label]) => ({ value, label }))
const vatItems = computed(() => (props.smallBusiness ? [0] : [...VAT_RATES]).map(rate => ({ value: rate, label: `${rate} %` })))
function priceOf(item: CatalogItem) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(props.day ?? '') ? props.day! : today('Europe/Berlin')
  return effectivePrice(item, item.prices ?? [], priceFor(props.customerId, props.customers ?? []), date)
}
const catalogItems = computed(() => props.catalog.map((c) => {
  const price = priceOf(c)
  return { value: c.id, label: `${c.name} · ${euro(price.unitPriceCents)}${PRICE_HINTS[price.source]}` }
}))
const pick = ref<number | undefined>(undefined)

function add(item?: CatalogItem) {
  const vat = props.smallBusiness ? 0 : (item?.vatRate ?? 19)
  lines.value.push(item
    ? { name: item.name, description: item.description ?? '', quantity: '1', unit: item.unit, price: priceText(priceOf(item).unitPriceCents), vatRate: vat, discount: '' }
    : { name: '', description: '', quantity: '1', unit: 'HUR', price: '', vatRate: vat, discount: '' })
}

watch(pick, (id) => {
  const item = props.catalog.find(c => c.id === id)
  if (item !== undefined) {
    add(item)
    emit('picked', item)
    pick.value = undefined
  }
})

function move(i: number, step: number) {
  const target = i + step
  if (target < 0 || target >= lines.value.length) return
  const [line] = lines.value.splice(i, 1)
  lines.value.splice(target, 0, line!)
}

function lineSum(line: LineForm): string {
  const q = parseQuantity(line.quantity)
  const p = parseAmount(line.price)
  const d = parsePercent(line.discount ?? '')
  return q === null || p === null || d === null ? '–' : euro(lineNet({ quantityMilli: q, unitPriceCents: p, discountBp: d }))
}

// One discount for the whole document is given as the same discount on every position:
// the e-invoice then carries it per line, and every amount stays exactly as printed.
const allDiscount = ref('')
const allDiscountValid = computed(() => allDiscount.value.trim() !== '' && parsePercent(allDiscount.value) !== null)
/** The reason field appears only with a discount; without one the server stores no reason. */
function hasDiscount(line: LineForm): boolean {
  return (parsePercent(line.discount ?? '') ?? 0) > 0
}

function discountAll() {
  if (!allDiscountValid.value) return
  for (const line of lines.value) line.discount = allDiscount.value.trim()
}

const sum = computed(() => totals(lines.value
  .map((l, i) => lineFromForm(l, i + 1, props.smallBusiness))
  .filter((l): l is Line => typeof l !== 'string')))
</script>

<template>
  <div class="space-y-3">
    <div v-for="(line, i) in lines" :key="i" class="space-y-2 rounded-md border border-default p-3">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-medium text-highlighted">Position {{ i + 1 }}</span>
        <div class="flex gap-1">
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-up" :aria-label="`Position ${i + 1} nach oben`" :disabled="i === 0" @click="move(i, -1)" />
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-down" :aria-label="`Position ${i + 1} nach unten`" :disabled="i === lines.length - 1" @click="move(i, 1)" />
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Position ${i + 1} entfernen`" @click="lines.splice(i, 1)" />
        </div>
      </div>
      <UFormField label="Bezeichnung" required>
        <UInput v-model="line.name" :maxlength="150" class="w-full" />
      </UFormField>
      <UFormField label="Beschreibung" hint="optional">
        <UTextarea v-model="line.description" :maxlength="500" :rows="2" autoresize class="w-full" />
      </UFormField>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <UFormField label="Menge">
          <UInput v-model="line.quantity" inputmode="decimal" class="w-full" />
        </UFormField>
        <UFormField label="Einheit">
          <USelect v-model="line.unit" :items="unitItems" class="w-full" />
        </UFormField>
        <UFormField label="Einzelpreis (€)">
          <UInput v-model="line.price" inputmode="decimal" placeholder="90,00" class="w-full" />
        </UFormField>
        <UFormField label="USt.">
          <USelect v-model="line.vatRate" :items="vatItems" class="w-full" />
        </UFormField>
        <UFormField label="Rabatt (%)">
          <UInput v-model="line.discount" inputmode="decimal" placeholder="0" class="w-full" />
        </UFormField>
        <div class="col-span-2 text-right text-sm sm:col-span-1 sm:pt-7">
          <span class="text-muted">Netto </span><strong>{{ lineSum(line) }}</strong>
        </div>
      </div>
      <UFormField v-if="hasDiscount(line)" label="Grund für den Rabatt" hint="optional">
        <UInput v-model="line.discountReason" :maxlength="100" placeholder="z. B. Treuerabatt" class="w-full" />
      </UFormField>
      <div v-if="periods" class="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <UFormField label="Leistung von" hint="optional" class="sm:col-span-2">
          <UInput v-model="line.periodFrom" type="date" class="w-full" />
        </UFormField>
        <UFormField label="Leistung bis" class="sm:col-span-2">
          <UInput v-model="line.periodTo" type="date" class="w-full" />
        </UFormField>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UButton color="neutral" variant="outline" icon="i-lucide-plus" @click="add()">
        Position
      </UButton>
      <USelect v-if="catalogItems.length > 0" v-model="pick" :items="catalogItems" placeholder="Artikel übernehmen …" :ui="ARTICLE_PICKER_UI" class="w-64 max-w-full" />
      <div v-if="lines.length > 1" class="flex items-center gap-2">
        <UInput v-model="allDiscount" inputmode="decimal" placeholder="Rabatt %" aria-label="Rabatt in Prozent für alle Positionen" class="w-28" />
        <UButton color="neutral" variant="outline" :disabled="!allDiscountValid" @click="discountAll()">
          Auf alle Positionen
        </UButton>
      </div>
    </div>

    <dl class="ml-auto max-w-xs space-y-1 text-sm">
      <div class="flex justify-between gap-4">
        <dt class="text-muted">
          Netto
        </dt>
        <dd>{{ euro(sum.net) }}</dd>
      </div>
      <div v-for="g in sum.groups.filter(g => g.rate > 0)" :key="g.rate" class="flex justify-between gap-4">
        <dt class="text-muted">
          USt. {{ g.rate }} %
        </dt>
        <dd>{{ euro(g.tax) }}</dd>
      </div>
      <div class="flex justify-between gap-4 font-semibold text-highlighted">
        <dt>Gesamt</dt>
        <dd>{{ euro(sum.gross) }}</dd>
      </div>
    </dl>
  </div>
</template>
