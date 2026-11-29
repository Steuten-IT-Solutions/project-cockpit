<script setup lang="ts">
import { CUSTOMER_KINDS, day, euro } from '#shared/lib/erp'
import type { PartnerFigures } from '#shared/lib/masterData'
import type { Customer } from '#shared/types/erp'

// All customers as a list; a row opens the customer's page (/erp/customer) with its data,
// invoices and quotes. Archived customers are hidden unless asked for.
useHead({ title: 'Kunden · Cockpit' })
const { data } = await useFetch<{ customers: (Customer & { figures: PartnerFigures })[] }>('/api/erp/customers')

// Older links (the global search before the customer pages existed) used ?edit=<id>.
const route = useRoute()
if (route.query.edit !== undefined) await navigateTo(`/erp/customer?id=${Number(route.query.edit)}`, { replace: true })

const state = useListState({ q: '', archived: '' }, { archived: ['', '1'] })
const { last, rowId, open: remember } = useLastOpened('customers')
const list = computed(() => (data.value?.customers ?? []).filter((c) => {
  if (c.archived && state.archived !== '1') return false
  const q = state.q.trim().toLowerCase()
  return q === '' || [c.name, c.contactName, c.city, c.email, c.vatId].filter(v => v).join(' ').toLowerCase().includes(q)
}))
const showArchived = computed({ get: () => state.archived === '1', set: (v: boolean) => { state.archived = v ? '1' : '' } })
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Kunden
      </PageTitle>
      <UButton to="/erp/customer?id=new" icon="i-lucide-plus">
        Neuer Kunde
      </UButton>
    </div>
    <div class="flex flex-wrap items-center gap-3">
      <UInput v-model="state.q" size="sm" icon="i-lucide-search" placeholder="Name, Ort, E-Mail" class="w-56" aria-label="Kunden suchen" />
      <USwitch v-model="showArchived" label="Archivierte zeigen" />
    </div>
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        {{ state.q ? 'Keine Treffer.' : 'Noch keine Kunden.' }}
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="c in list" :id="rowId(c.id)" :key="c.id" :class="c.archived ? 'opacity-60' : ''">
          <RecordRow
            :to="`/erp/customer?id=${c.id}`"
            :icon="c.kind === 'business' ? 'i-lucide-building-2' : 'i-lucide-user'"
            :color="c.figures.overdueCents > 0 ? 'error' : 'primary'"
            :highlighted="last === c.id"
            @click="remember(c.id)"
          >
            <strong>{{ c.name }}</strong>
            <span class="ml-1 hidden text-xs text-muted sm:inline">{{ CUSTOMER_KINDS[c.kind] }}</span>
            <template #detail>
              {{ [c.contactName, `${c.postcode} ${c.city}`.trim(), c.archived ? 'archiviert' : null].filter(v => v).join(' · ') }}
            </template>
            <template #aside>
              <template v-if="c.figures.openCents > 0">
                <strong class="tabular-nums">{{ euro(c.figures.openCents) }}</strong>
                <UBadge :color="c.figures.overdueCents > 0 ? 'error' : 'info'" variant="subtle" size="sm" :label="c.figures.overdueCents > 0 ? 'überfällig' : 'offen'" />
              </template>
              <span v-else class="text-right text-xs text-muted">
                {{ c.figures.invoices === 1 ? '1 Rechnung' : `${c.figures.invoices} Rechnungen` }}<template v-if="c.figures.lastDate"><br>zuletzt {{ day(c.figures.lastDate) }}</template>
              </span>
            </template>
          </RecordRow>
        </li>
      </ul>
    </UCard>
  </div>
</template>
