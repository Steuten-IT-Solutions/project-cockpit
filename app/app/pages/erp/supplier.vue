<script setup lang="ts">
import { day, ibanText, incomingAmount, INCOMING_CATEGORIES } from '#shared/lib/erp'
import type { PartnerFigures } from '#shared/lib/masterData'
import type { IncomingInvoice, Supplier } from '#shared/types/erp'

// One supplier: its master data (editable), key figures and its incoming invoices.
// ?id=new creates a supplier ("Anlegen"); then the page switches to the new supplier's address,
// where every change is saved automatically.
interface Page { supplier: Supplier, invoices: IncomingInvoice[], figures: PartnerFigures, today: string }
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
// Nothing to load for a new supplier; after saving, the address changes and the data loads.
const { data, refresh, error } = await useFetch<Page>(() => `/api/erp/suppliers/${encodeURIComponent(id.value)}`, { immediate: !isNew.value })
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Diesen Lieferanten gibt es nicht.', fatal: true })
}
const page = computed(() => (isNew.value ? null : data.value ?? null))
const supplier = computed(() => page.value?.supplier ?? null)
useHead({ title: computed(() => `${supplier.value?.name ?? 'Neuer Lieferant'} · Cockpit`) })
const { busy } = useAction()

const form = reactive({ name: '', vatId: '', taxNumber: '', iban: '', email: '', street: '', postcode: '', city: '', country: 'DE', note: '' })
function fill() {
  const s = supplier.value
  Object.assign(form, {
    name: s?.name ?? '', vatId: s?.vatId ?? '', taxNumber: s?.taxNumber ?? '', iban: s?.iban ? ibanText(s.iban) : '', email: s?.email ?? '',
    street: s?.street ?? '', postcode: s?.postcode ?? '', city: s?.city ?? '', country: s?.country ?? 'DE', note: s?.note ?? '',
  })
}
// Refilled only when another supplier is opened, not after each automatic save (see customer.vue).
watch(() => supplier.value?.id, () => {
  fill()
  auto.reset()
})
const formError = ref<string | null>(null)

// An existing supplier saves itself shortly after each change (no button).
fill()
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/suppliers/${id.value}`, { ...form })
  },
  saved: refresh,
  enabled: () => !isNew.value && supplier.value !== null,
})

// A new supplier is created with the "Anlegen" button; from then on it saves itself.
async function create() {
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/suppliers', { ...form })
    useNotice().ok(result.message)
    await navigateTo(`/erp/supplier?id=${result.id}`, { replace: true })
    // With immediate: false, useFetch does not load by itself when the address changes.
    await refresh()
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

const STATUS: Record<string, { label: string, color: 'info' | 'success' | 'neutral' }> = {
  open: { label: 'Offen', color: 'info' }, paid: { label: 'Bezahlt', color: 'success' }, discarded: { label: 'Verworfen', color: 'neutral' },
}
const overdue = (i: IncomingInvoice) => i.status === 'open' && i.dueDate !== null && page.value !== null && i.dueDate < page.value.today
</script>

<template>
  <div class="space-y-4">
    <div>
      <UButton to="/erp/suppliers" color="neutral" variant="link" icon="i-lucide-arrow-left" class="-ml-2.5">
        Lieferanten
      </UButton>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <PageTitle icon="i-lucide-truck">
        {{ supplier?.name ?? 'Neuer Lieferant' }}
      </PageTitle>
      <UButton v-if="supplier" to="/erp/incoming#erfassen" icon="i-lucide-camera" color="neutral" variant="outline">
        Beleg erfassen
      </UButton>
    </div>

    <PartnerFigures v-if="page" :figures="page.figures" open-label="Zu zahlen" />

    <div class="grid gap-4 lg:grid-cols-2">
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Stammdaten
          </h2>
        </template>
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" class="mb-4" role="alert" />
        <form class="space-y-3" @submit.prevent="submit">
          <UFormField label="Name" required>
            <UInput v-model="form.name" :maxlength="100" class="w-full" />
          </UFormField>
          <UFormField label="Straße und Hausnummer" hint="optional">
            <UInput v-model="form.street" :maxlength="100" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-3 gap-3">
            <UFormField label="PLZ">
              <UInput v-model="form.postcode" :maxlength="10" class="w-full" />
            </UFormField>
            <UFormField label="Ort" class="col-span-2">
              <UInput v-model="form.city" :maxlength="100" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Land">
            <CountrySelect v-model="form.country" />
          </UFormField>
          <UFormField label="E-Mail" hint="optional">
            <UInput v-model="form.email" type="email" :maxlength="190" class="w-full" />
          </UFormField>
          <UFormField label="IBAN" hint="optional" help="Weicht die IBAN einer neuen Eingangsrechnung davon ab, weist das Cockpit darauf hin.">
            <UInput v-model="form.iban" :maxlength="50" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-2 gap-3">
            <UFormField label="USt-IdNr." hint="optional">
              <UInput v-model="form.vatId" :maxlength="20" class="w-full" />
            </UFormField>
            <UFormField label="Steuernummer" hint="optional">
              <UInput v-model="form.taxNumber" :maxlength="30" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Notiz" hint="optional">
            <UInput v-model="form.note" :maxlength="255" class="w-full" />
          </UFormField>
          <UButton v-if="isNew" type="submit" :loading="busy === 'save'">
            Anlegen
          </UButton>
          <AutoSaveStatus v-else :auto="auto" />
        </form>
      </UCard>

      <UCard v-if="page" class="order-first lg:order-none">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Eingangsrechnungen
          </h2>
        </template>
        <p v-if="page.invoices.length === 0" class="text-sm text-muted">
          Noch keine Eingangsrechnungen.
        </p>
        <ul v-else class="divide-y divide-default">
          <li v-for="i in page.invoices" :key="i.id">
            <RecordRow
              :to="`/erp/incoming-invoice?id=${i.id}`"
              :icon="i.kind === 'credit' ? 'i-lucide-undo-2' : i.status === 'paid' ? 'i-lucide-circle-check' : overdue(i) ? 'i-lucide-alarm-clock' : 'i-lucide-inbox'"
              :color="overdue(i) ? 'error' : STATUS[i.status]!.color"
            >
              <strong>{{ i.number }}</strong>
              <template #detail>
                <span v-if="i.description" class="block text-default">{{ i.description }}</span>
                {{ day(i.issueDate) }} · {{ INCOMING_CATEGORIES[i.category] }}<span v-if="i.dueDate && i.status === 'open'" :class="overdue(i) ? 'text-error' : ''"> · fällig {{ day(i.dueDate) }}</span>
              </template>
              <template #aside>
                <strong class="tabular-nums">{{ incomingAmount(i, i.kind === 'credit' ? -1 : 1) }}</strong>
                <UBadge :color="STATUS[i.status]!.color" variant="subtle" size="sm" :label="i.kind === 'credit' ? (i.status === 'paid' ? 'Erstattet' : 'Gutschrift') : STATUS[i.status]!.label" />
              </template>
            </RecordRow>
          </li>
        </ul>
      </UCard>
    </div>
  </div>
</template>
