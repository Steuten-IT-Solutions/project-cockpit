<script setup lang="ts">
import { day, euro } from '#shared/lib/erp'
import type { PartnerFigures } from '#shared/lib/masterData'
import type { Supplier } from '#shared/types/erp'

// All suppliers as a list, like the customers; a row opens the supplier's page
// (/erp/supplier) with its data and incoming invoices. New suppliers also appear by
// themselves when an incoming invoice of an unknown sender is entered.
useHead({ title: 'Lieferanten · Cockpit' })
const { data } = await useFetch<{ suppliers: (Supplier & { figures: PartnerFigures })[] }>('/api/erp/suppliers')

const state = useListState({ q: '' })
const { last, rowId, open: remember } = useLastOpened('suppliers')
const list = computed(() => (data.value?.suppliers ?? []).filter((s) => {
  const q = state.q.trim().toLowerCase()
  return q === '' || [s.name, s.city, s.email, s.vatId, s.iban].filter(v => v).join(' ').toLowerCase().includes(q)
}))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Lieferanten
      </PageTitle>
      <UButton to="/erp/supplier?id=new" icon="i-lucide-plus">
        Neuer Lieferant
      </UButton>
    </div>
    <UInput v-model="state.q" size="sm" icon="i-lucide-search" placeholder="Name, Ort, USt-IdNr., IBAN" class="w-64" aria-label="Lieferanten suchen" />
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        {{ state.q ? 'Keine Treffer.' : 'Noch keine Lieferanten. Sie entstehen auch beim Erfassen einer Eingangsrechnung.' }}
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="s in list" :id="rowId(s.id)" :key="s.id">
          <RecordRow
            :to="`/erp/supplier?id=${s.id}`"
            icon="i-lucide-truck"
            :color="s.figures.overdueCents > 0 ? 'error' : 'primary'"
            :highlighted="last === s.id"
            @click="remember(s.id)"
          >
            <strong>{{ s.name }}</strong>
            <template #detail>
              {{ [[s.postcode, s.city].filter(v => v).join(' '), s.email].filter(v => v).join(' · ') || 'keine Adresse' }}
            </template>
            <template #aside>
              <template v-if="s.figures.openCents > 0 || s.figures.pendingEuro">
                <strong class="tabular-nums">{{ [s.figures.openCents > 0 ? euro(s.figures.openCents) : null, s.figures.pendingEuro].filter(v => v).join(' + ') }}</strong>
                <UBadge :color="s.figures.overdueCents > 0 ? 'error' : 'info'" variant="subtle" size="sm" :label="s.figures.overdueCents > 0 ? 'überfällig' : 'zu zahlen'" />
              </template>
              <span v-else class="text-right text-xs text-muted">
                {{ s.figures.invoices === 1 ? '1 Rechnung' : `${s.figures.invoices} Rechnungen` }}<template v-if="s.figures.lastDate"><br>zuletzt {{ day(s.figures.lastDate) }}</template>
              </span>
            </template>
          </RecordRow>
        </li>
      </ul>
    </UCard>
  </div>
</template>
