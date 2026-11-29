<script setup lang="ts">
import { day, euro, INVOICE_STATES, REMINDER_LEVELS } from '#shared/lib/erp'
import type { InvoiceSummary } from '#shared/types/erp'

// All invoices with filters; the open items (offene Posten) are the filter "Offen".
useHead({ title: 'Rechnungen · Cockpit' })
const { data } = await useFetch<{ invoices: InvoiceSummary[], today: string }>('/api/erp/invoices')

const FILTERS = [
  { value: 'all', label: 'Alle' },
  { value: 'unpaid', label: 'Offen' },
  { value: 'overdue', label: 'Überfällig' },
  { value: 'draft', label: 'Entwürfe' },
  { value: 'paid', label: 'Bezahlt' },
]
// Filter and search live in the address (?filter=unpaid&q=…), so going back from an invoice
// shows the list as it was; the overview links here with ?filter=… too.
const state = useListState({ filter: 'all', q: '' }, { filter: FILTERS.map(f => f.value) })
const { last, rowId, open: remember } = useLastOpened('invoices')
const list = computed(() => (data.value?.invoices ?? []).filter((i) => {
  if (state.filter === 'unpaid' && i.state !== 'open' && i.state !== 'overdue') return false
  if (state.filter !== 'all' && state.filter !== 'unpaid' && i.state !== state.filter) return false
  const q = state.q.trim().toLowerCase()
  return q === '' || `${i.number ?? ''} ${i.customerName}`.toLowerCase().includes(q)
}))
const open = computed(() => (data.value?.invoices ?? []).filter(i => i.state === 'open' || i.state === 'overdue'))
const openSum = computed(() => open.value.reduce((s, i) => s + i.grossCents - i.paidCents, 0))
const overdueSum = computed(() => open.value.filter(i => i.state === 'overdue').reduce((s, i) => s + i.grossCents - i.paidCents, 0))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Rechnungen
      </PageTitle>
      <UButton to="/erp/invoice?id=new" icon="i-lucide-plus">
        Neue Rechnung
      </UButton>
    </div>
    <p class="text-sm text-muted">
      Offen <strong class="text-highlighted">{{ euro(openSum) }}</strong> · davon überfällig <strong :class="overdueSum > 0 ? 'text-error' : 'text-highlighted'">{{ euro(overdueSum) }}</strong>
    </p>
    <div class="flex flex-wrap gap-2">
      <UButton v-for="f in FILTERS" :key="f.value" size="sm" :color="state.filter === f.value ? 'primary' : 'neutral'" :variant="state.filter === f.value ? 'solid' : 'outline'" @click="state.filter = f.value">
        {{ f.label }}
      </UButton>
      <UInput v-model="state.q" size="sm" icon="i-lucide-search" placeholder="Nummer oder Kunde" class="w-56" aria-label="Suchen" />
    </div>
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Keine Rechnungen.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="i in list" :id="rowId(i.id)" :key="i.id">
          <RecordRow
            :to="`/erp/invoice?id=${i.id}`"
            :icon="i.state === 'overdue' ? 'i-lucide-alarm-clock' : i.state === 'paid' ? 'i-lucide-circle-check' : i.state === 'draft' ? 'i-lucide-file-pen-line' : 'i-lucide-receipt-text'"
            :color="INVOICE_STATES[i.state]!.tone"
            :highlighted="last === i.id"
            @click="remember(i.id)"
          >
            <strong>{{ i.number ?? 'Entwurf' }}</strong>
            <span class="ml-2">{{ i.customerName }}</span>
            <template #detail>
              {{ i.issueDate ? `vom ${day(i.issueDate)}` : `Leistung ${day(i.deliveryDate)}` }}<span v-if="i.dueDate && i.type === '380' && i.state !== 'paid' && i.state !== 'cancelled'"> · fällig {{ day(i.dueDate) }}</span><span v-if="i.reminderLevel > 0" class="text-warning"> · {{ REMINDER_LEVELS[i.reminderLevel] }}</span>
            </template>
            <template #aside>
              <strong class="tabular-nums">{{ euro(i.grossCents) }}</strong>
              <UBadge :color="INVOICE_STATES[i.state]!.tone" variant="subtle" size="sm" :label="INVOICE_STATES[i.state]!.label" />
            </template>
          </RecordRow>
        </li>
      </ul>
    </UCard>
  </div>
</template>
