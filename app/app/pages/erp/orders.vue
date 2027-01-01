<script setup lang="ts">
import { orderStatus } from '#shared/lib/signatures'
import type { SignaturePage } from '#shared/types/erp'

// Orders without a quote (AU-…): what a customer confirms by link or signs on site, often for an
// appointment. Confirmations of quotes (AB-…) are on pages/erp/sales.vue.
useHead({ title: 'Aufträge · Cockpit' })
const { data } = await useFetch<SignaturePage>('/api/erp/signatures')
const { time } = useFormat()
const TABS = [{ value: 'all', label: 'Alle' }, { value: 'open', label: 'Offen' }, { value: 'confirmed', label: 'Bestätigt' }, { value: 'withdrawn', label: 'Widerrufen' }]
// The chosen tab lives in the address, so going back from an order keeps it.
const state = useListState({ state: 'all' }, { state: TABS.map(t => t.value) })
const { last, rowId, open: remember } = useLastOpened('orders')
const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
const orders = computed(() => (data.value?.signatures ?? []).filter(s => s.kind === 'job').sort((a, b) => b.id - a.id))
const list = computed(() => orders.value.filter(o => state.state === 'all' || orderStatus(o, now).state === state.state))
/** Sent without the link of a contract: someone has to find out which one is meant. */
const unmatched = computed(() => (data.value?.withdrawals ?? []).filter(w => w.signatureId === null))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>Aufträge</PageTitle>
      <UButton to="/erp/order?id=new" icon="i-lucide-plus">
        Neuer Auftrag
      </UButton>
    </div>
    <p class="text-sm text-muted">
      Aufträge ohne Angebot (AU-…), auch aus deinen Terminen. Auftragsbestätigungen zu Angeboten (AB-…) stehen unter <NuxtLink to="/erp/sales?kind=order" class="underline">Angebote & AB</NuxtLink>.
    </p>
    <UAlert
      v-for="w in unmatched" :key="w.id" color="warning" variant="subtle" icon="i-lucide-undo-2" title="Widerruf ohne zugeordneten Vertrag"
      :description="`${w.name} (${w.email}) hat am ${time(w.receivedAt)} „${w.contract}“ widerrufen. Bitte ordne ihn selbst zu.`" />
    <div class="flex flex-wrap gap-2">
      <UButton v-for="t in TABS" :key="t.value" size="sm" :color="state.state === t.value ? 'primary' : 'neutral'" :variant="state.state === t.value ? 'solid' : 'outline'" @click="state.state = t.value">
        {{ t.label }}
      </UButton>
    </div>
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="o in list" :id="rowId(o.id)" :key="o.id">
          <OrderRow :order="o" with-customer :highlighted="last === o.id" @click="remember(o.id)" />
        </li>
      </ul>
    </UCard>
  </div>
</template>
