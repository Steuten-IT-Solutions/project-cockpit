<script setup lang="ts">
import { euro, UNITS } from '#shared/lib/erp'
import type { CatalogItem } from '#shared/types/erp'

// Products and services offered again and again, as a list; a row opens the article's page
// (/erp/article). A position copies name, unit and price from here; changing an article
// later does not change existing documents.
useHead({ title: 'Artikel · Cockpit' })
const { data } = await useFetch<{ catalog: CatalogItem[], smallBusiness: boolean }>('/api/erp/catalog')

// Older links (the global search before the article pages existed) used ?edit=<id>.
const route = useRoute()
if (route.query.edit !== undefined) await navigateTo(`/erp/article?id=${Number(route.query.edit)}`, { replace: true })

const state = useListState({ q: '', archived: '' }, { archived: ['', '1'] })
const { last, rowId, open: remember } = useLastOpened('articles')
const list = computed(() => (data.value?.catalog ?? []).filter((c) => {
  if (c.archived && state.archived !== '1') return false
  const q = state.q.trim().toLowerCase()
  return q === '' || `${c.name} ${c.description ?? ''}`.toLowerCase().includes(q)
}))
const showArchived = computed({ get: () => state.archived === '1', set: (v: boolean) => { state.archived = v ? '1' : '' } })
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Artikel
      </PageTitle>
      <UButton to="/erp/article?id=new" icon="i-lucide-plus">
        Neuer Artikel
      </UButton>
    </div>
    <div class="flex flex-wrap items-center gap-3">
      <UInput v-model="state.q" size="sm" icon="i-lucide-search" placeholder="Bezeichnung" class="w-56" aria-label="Artikel suchen" />
      <USwitch v-model="showArchived" label="Archivierte zeigen" />
    </div>
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        {{ state.q ? 'Keine Treffer.' : 'Noch keine Artikel, z. B. „Stundensatz Entwicklung“ oder „Hosting-Paket“.' }}
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="c in list" :id="rowId(c.id)" :key="c.id" :class="c.archived ? 'opacity-60' : ''">
          <RecordRow :to="`/erp/article?id=${c.id}`" icon="i-lucide-package" color="primary" :highlighted="last === c.id" @click="remember(c.id)">
            <strong>{{ c.name }}</strong>
            <UBadge v-if="c.isDefault" color="primary" variant="subtle" size="sm" label="Standard" class="ml-2" />
            <template #detail>
              {{ [c.description, c.archived ? 'archiviert' : null].filter(v => v).join(' · ') || UNITS[c.unit] }}
            </template>
            <template #aside>
              <strong class="tabular-nums">{{ euro(c.unitPriceCents) }}</strong>
              <span class="text-xs text-muted">je {{ UNITS[c.unit] }}<template v-if="!data.smallBusiness"> · {{ c.vatRate }} %</template><template v-if="c.prices?.length"> · {{ c.prices.length === 1 ? '1 Sonderpreis' : `${c.prices.length} Sonderpreise` }}</template></span>
            </template>
          </RecordRow>
        </li>
      </ul>
    </UCard>
  </div>
</template>
