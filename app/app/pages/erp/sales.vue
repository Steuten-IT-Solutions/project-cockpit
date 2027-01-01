<script setup lang="ts">
import { day, euro, ORDER_STATES, QUOTE_STATES } from '#shared/lib/erp'
import type { SalesDocument } from '#shared/types/erp'

// Quotes and order confirmations.
useHead({ title: 'Angebote & Auftragsbestätigungen · Cockpit' })
const { data } = await useFetch<{ documents: Omit<SalesDocument, 'lines'>[], today: string }>('/api/erp/sales')
// The chosen tab lives in the address (?kind=order), so going back from a document keeps it.
const state = useListState({ kind: 'quote' }, { kind: ['quote', 'order'] })
const { last, rowId, open: remember } = useLastOpened('sales')
const list = computed(() => (data.value?.documents ?? []).filter(d => d.kind === state.kind))
const COLORS: Record<string, 'neutral' | 'info' | 'success' | 'error'> = { draft: 'neutral', sent: 'info', accepted: 'success', rejected: 'error', invoiced: 'success' }
const label = (d: Omit<SalesDocument, 'lines'>) => (d.kind === 'quote' ? QUOTE_STATES : ORDER_STATES)[d.status] ?? d.status
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Angebote & Auftragsbestätigungen
      </PageTitle>
      <div class="flex gap-2">
        <UButton to="/erp/sales-document?id=new&kind=quote" icon="i-lucide-plus">
          Neues Angebot
        </UButton>
        <UButton to="/erp/sales-document?id=new&kind=order" icon="i-lucide-plus" color="neutral" variant="outline">
          Auftragsbestätigung
        </UButton>
      </div>
    </div>
    <p class="text-sm text-muted">
      Aufträge ohne Angebot (AU-…) stehen unter <NuxtLink to="/erp/orders" class="underline">Aufträge</NuxtLink>.
    </p>
    <div class="flex gap-2">
      <UButton size="sm" :color="state.kind === 'quote' ? 'primary' : 'neutral'" :variant="state.kind === 'quote' ? 'solid' : 'outline'" @click="state.kind = 'quote'">
        Angebote
      </UButton>
      <UButton size="sm" :color="state.kind === 'order' ? 'primary' : 'neutral'" :variant="state.kind === 'order' ? 'solid' : 'outline'" @click="state.kind = 'order'">
        Auftragsbestätigungen
      </UButton>
    </div>
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="d in list" :id="rowId(d.id)" :key="d.id">
          <RecordRow
            :to="`/erp/sales-document?id=${d.id}`"
            :icon="d.kind === 'quote' ? 'i-lucide-file-pen-line' : 'i-lucide-file-check'"
            :color="COLORS[d.status] ?? 'neutral'"
            :highlighted="last === d.id"
            @click="remember(d.id)"
          >
            <strong>{{ d.number ?? 'Entwurf' }}</strong> <span class="ml-1">{{ d.customerName }}</span>
            <template #detail>
              <template v-if="d.issueDate">
                vom {{ day(d.issueDate) }}
              </template>
              <span v-if="d.kind === 'quote' && d.validUntil && d.status === 'sent'" :class="d.validUntil < data.today ? 'text-error' : ''"> · gültig bis {{ day(d.validUntil) }}</span>
              <span v-if="d.invoiceNumber"> · Rechnung {{ d.invoiceNumber }}</span>
            </template>
            <template #aside>
              <strong class="tabular-nums">{{ euro(d.grossCents) }}</strong>
              <UBadge :color="COLORS[d.status] ?? 'neutral'" variant="subtle" size="sm" :label="label(d)" />
            </template>
          </RecordRow>
        </li>
      </ul>
    </UCard>
  </div>
</template>
