<script setup lang="ts">
import { addressLine } from '#shared/lib/customerForm'
import { day, euro } from '#shared/lib/erp'
import { CAR_RATE_CENTS, kmText, metresFrom, type Trip, tripCents, type TripTotals } from '#shared/lib/trips'
import type { Customer } from '#shared/types/erp'

// Business trips with the private car, for the EÜR (shared/lib/trips.ts). A trip to the same
// customer proposes destination and kilometres of the last one.
useHead({ title: 'Fahrten · Cockpit' })

interface Page { year: number, currentYear: number, today: string, trips: Trip[], totals: TripTotals, customers: { id: number, name: string, address: string }[] }
const route = useRoute()
const year = ref<number | null>(Number(route.query.year) || null)
const { data, refresh, error } = await useFetch<Page>('/api/erp/trips', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
const { busy, run } = useAction()
const yearItems = computed(() => Array.from({ length: 4 }, (_, i) => (data.value?.currentYear ?? new Date().getFullYear()) - i))
const selectedYear = computed({
  get: () => data.value?.year ?? new Date().getFullYear(),
  set: (v: number) => { year.value = v },
})

const NONE = 'none'
const empty = () => ({ tripOn: data.value?.today ?? '', customerId: NONE, destination: '', purpose: '', km: '', roundTrip: true })
const form = reactive(empty())
const editId = ref<number | null>(null)
const customerItems = computed(() => {
  const list = (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name }))
  // An archived customer of a trip being corrected stays selectable.
  const own = data.value?.trips.find(t => t.id === editId.value)
  if (own?.customerId && !list.some(c => c.value === String(own.customerId))) list.push({ value: String(own.customerId), label: own.customerName ?? '' })
  return [{ value: NONE, label: '– kein Kunde –' }, ...list]
})
/** Kilometres for the field, with the two decimals it accepts. */
const kmInput = (metres: number) => String(Math.round(metres / 10) / 100).replace('.', ',')

/** Choosing a customer fills in what the last trip there had, else the customer's address. */
function pickCustomer(id: string) {
  form.customerId = id
  if (id === NONE || editId.value !== null) return
  const last = data.value?.trips.find(t => String(t.customerId) === id)
  if (last) Object.assign(form, { destination: last.destination, km: kmInput(last.metres / 2), roundTrip: true })
  else form.destination = data.value?.customers.find(c => String(c.id) === id)?.address ?? ''
}
/** A customer just created in the select: added to the choices and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [{ id: c.id, name: c.name, address: addressLine(c) }, ...data.value.customers] }
  pickCustomer(String(c.id))
}
const preview = computed(() => {
  const single = metresFrom(form.km)
  if (single === null || single === 0) return null
  const metres = form.roundTrip ? single * 2 : single
  return `${kmText(metres)} × ${euro(CAR_RATE_CENTS)} = ${euro(tripCents(metres))}`
})

function edit(t: Trip) {
  editId.value = t.id
  Object.assign(form, { tripOn: t.tripOn, customerId: t.customerId === null ? NONE : String(t.customerId), destination: t.destination, purpose: t.purpose, km: kmInput(t.metres), roundTrip: false })
  document.getElementById('fahrt')?.scrollIntoView({ behavior: 'smooth' })
}
function reset() {
  editId.value = null
  Object.assign(form, empty())
}
async function save() {
  const body = { ...form, customerId: form.customerId === NONE ? null : Number(form.customerId) }
  const id = editId.value
  if (await run('save', () => cockpitSend(id === null ? 'POST' : 'PUT', id === null ? '/api/erp/trips' : `/api/erp/trips/${id}`, body)) === null) return
  reset()
  await refresh()
}
async function remove(t: Trip) {
  if (await run(`remove-${t.id}`, () => cockpitSend('DELETE', `/api/erp/trips/${t.id}`)) === null) return
  if (editId.value === t.id) reset()
  await refresh()
}
</script>

<template>
  <UAlert v-if="error" color="error" variant="subtle" :title="errorMessage(error)" />
  <div v-else-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Fahrten {{ data.year }}
      </PageTitle>
      <USelect v-model="selectedYear" :items="yearItems" class="w-28" aria-label="Jahr" />
    </div>
    <p class="max-w-3xl text-sm text-muted">
      Fahrten für die Firma mit deinem privaten Auto, z. B. zu Kunden. Jeder gefahrene Kilometer zählt mit {{ euro(CAR_RATE_CENTS) }} als Ausgabe im
      <NuxtLink :to="`/erp/annual?year=${data.year}`" class="underline">Jahresabschluss</NuxtLink>, Hin- und Rückweg. Damit sind Benzin, Versicherung und Abnutzung abgegolten; Parkgebühren kommen extra dazu.
      Fahrten für deinen Arbeitgeber und private Fahrten gehören nicht hierher.
    </p>

    <UCard id="fahrt" class="max-w-3xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ editId === null ? 'Fahrt eintragen' : 'Fahrt ändern' }}
        </h2>
      </template>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
        <UFormField label="Datum" required>
          <UInput v-model="form.tripOn" type="date" :max="data.today" class="w-full" />
        </UFormField>
        <UFormField label="Kunde" hint="optional">
          <CustomerPicker :model-value="form.customerId" :items="customerItems" @update:model-value="pickCustomer" @created="customerCreated" />
        </UFormField>
        <UFormField label="Ziel" required>
          <UInput v-model="form.destination" :maxlength="150" placeholder="Straße, Ort" class="w-full" />
        </UFormField>
        <UFormField label="Anlass" required>
          <UInput v-model="form.purpose" :maxlength="200" placeholder="z. B. Einrichtung vor Ort" class="w-full" />
        </UFormField>
        <UFormField :label="form.roundTrip ? 'Kilometer, einfacher Weg' : 'Kilometer insgesamt'" required :help="preview ?? undefined">
          <UInput v-model="form.km" inputmode="decimal" placeholder="12,5" class="w-full" />
        </UFormField>
        <div class="sm:pt-7">
          <USwitch v-model="form.roundTrip" label="Hin und zurück" />
        </div>
        <div class="flex gap-2 sm:col-span-2">
          <UButton type="submit" :icon="editId === null ? 'i-lucide-plus' : 'i-lucide-check'" :loading="busy === 'save'">
            {{ editId === null ? 'Eintragen' : 'Speichern' }}
          </UButton>
          <UButton v-if="editId !== null" color="neutral" variant="ghost" @click="reset">
            Abbrechen
          </UButton>
        </div>
      </form>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ data.totals.count === 1 ? '1 Fahrt' : `${data.totals.count} Fahrten` }}
          </h2>
          <span class="tabular-nums">{{ kmText(data.totals.metres) }} · <strong>{{ euro(data.totals.amountCents) }}</strong></span>
        </div>
      </template>
      <p v-if="data.trips.length === 0" class="text-sm text-muted">
        Noch keine Fahrten in {{ data.year }}.
      </p>
      <ul v-else class="divide-y divide-default text-sm">
        <li v-for="t in data.trips" :key="t.id" class="flex items-start justify-between gap-3 py-2">
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ day(t.tripOn) }} · {{ t.purpose }}
            </p>
            <p class="break-words text-muted">
              {{ [t.customerName, t.destination].filter(v => v).join(' · ') }}
            </p>
          </div>
          <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <span class="text-right tabular-nums">{{ kmText(t.metres) }}<br><strong>{{ euro(t.amountCents) }}</strong></span>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`Fahrt vom ${day(t.tripOn)} ändern`" @click="edit(t)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Fahrt vom ${day(t.tripOn)} löschen`" :loading="busy === `remove-${t.id}`" @click="remove(t)" />
          </div>
        </li>
      </ul>
    </UCard>
  </div>
</template>
