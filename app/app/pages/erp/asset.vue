<script setup lang="ts">
import { type Asset, type AssetForm, assetToForm, type AssetYear, emptyAssetForm } from '#shared/lib/assets'
import { euro } from '#shared/lib/erp'

// One fixed asset: its data (saved automatically) and the depreciation of every year.
interface Page {
  asset: Asset
  schedule: AssetYear[]
  invoice: { id: number, supplierName: string, number: string, netCents: number, grossCents: number } | null
  smallBusiness: boolean
}
const route = useRoute()
const id = computed(() => String(route.query.id ?? ''))
const { data, refresh, error } = await useFetch<Page>(() => `/api/erp/assets/${encodeURIComponent(id.value)}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Dieses Anlagegut gibt es nicht.', fatal: true })
}
useHead({ title: computed(() => `${data.value?.asset.name ?? 'Anlagegut'} · Cockpit`) })
const { busy, run } = useAction()

const form = ref<AssetForm>(emptyAssetForm())
function fill() {
  if (data.value) form.value = assetToForm(data.value.asset)
}
fill()
// Refilled only when another asset is opened, not after each automatic save (see customer.vue).
watch(() => data.value?.asset.id, () => {
  fill()
  auto.reset()
})
const auto = useAutoSave({
  values: () => ({ ...form.value }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/assets/${id.value}`, { ...form.value })
  },
  saved: refresh,
  enabled: () => data.value !== undefined && data.value !== null,
})

const confirmDelete = ref(false)
async function remove() {
  if (await run('delete', () => cockpitSend('DELETE', `/api/erp/assets/${id.value}`)) !== null) await navigateTo('/erp/assets')
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <NuxtLink to="/erp/assets" class="text-sm text-muted hover:underline">
      ← Alle Anlagen
    </NuxtLink>
    <PageTitle>
      {{ data.asset.name }}
    </PageTitle>

    <UCard class="max-w-3xl">
      <form class="space-y-3" @submit.prevent="auto.flush()">
        <p v-if="data.invoice" class="text-sm text-muted">
          Gekauft mit
          <NuxtLink :to="`/erp/incoming-invoice?id=${data.invoice.id}`" class="hover:underline">
            {{ data.invoice.supplierName }} · {{ data.invoice.number }}
          </NuxtLink>
          (netto {{ euro(data.invoice.netCents) }}, brutto {{ euro(data.invoice.grossCents) }}).
        </p>
        <ErpAssetFields v-model="form" :small-business="data.smallBusiness" :invoice-label="data.invoice ? `${data.invoice.supplierName} · ${data.invoice.number}` : null" />
        <AutoSaveStatus :auto="auto" />
      </form>
    </UCard>

    <UCard class="max-w-3xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Abschreibung je Jahr
        </h2>
      </template>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-muted">
              <th class="py-1 pr-2 font-normal">
                Jahr
              </th>
              <th class="py-1 pr-2 text-right font-normal">
                Anfang
              </th>
              <th class="py-1 pr-2 text-right font-normal">
                Abschreibung
              </th>
              <th class="py-1 pr-2 text-right font-normal">
                Abgang
              </th>
              <th class="py-1 text-right font-normal">
                Ende
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="y in data.schedule" :key="y.year" class="border-t border-default">
              <td class="py-1 pr-2">
                {{ y.year }}
              </td>
              <td class="py-1 pr-2 text-right whitespace-nowrap">
                {{ euro(y.bookStartCents + y.additionCents) }}
              </td>
              <td class="py-1 pr-2 text-right whitespace-nowrap">
                {{ euro(y.depreciationCents) }}
                <span v-if="y.privateUseCents > 0" class="block text-xs text-muted">davon privat {{ euro(y.privateUseCents) }}</span>
              </td>
              <td class="py-1 pr-2 text-right whitespace-nowrap">
                <template v-if="y.disposalBookCents > 0 || y.proceedsCents > 0">
                  {{ euro(y.disposalBookCents) }}
                  <span class="block text-xs text-muted">Erlös {{ euro(y.proceedsCents) }}</span>
                </template>
                <template v-else>
                  –
                </template>
              </td>
              <td class="py-1 text-right font-medium whitespace-nowrap text-highlighted">
                {{ euro(y.bookEndCents) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </UCard>

    <UCard class="max-w-3xl">
      <p class="text-sm text-muted">
        Ist es kaputt, verkauft oder privat geworden? Dann trag oben den Abgang ein, nicht löschen. Löschen nur, wenn es versehentlich angelegt wurde;
        die Rechnung zählt dann wieder ganz als Ausgabe.
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton v-if="!confirmDelete" color="error" variant="ghost" @click="confirmDelete = true">
          Löschen …
        </UButton>
        <template v-else>
          <UButton color="error" :loading="busy === 'delete'" @click="remove">
            Endgültig löschen
          </UButton>
          <UButton color="neutral" variant="ghost" @click="confirmDelete = false">
            Abbrechen
          </UButton>
        </template>
      </div>
    </UCard>
  </div>
</template>
