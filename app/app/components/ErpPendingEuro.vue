<script setup lang="ts">
import { currencyText, day, type PendingEuro, pendingText } from '#shared/lib/erp'

// The hint next to sums in euros: invoices in another currency that were entered before the
// debit have no euro amount yet, so the sums are incomplete. Shows nothing if there are none.
defineProps<{ list: PendingEuro[] }>()
</script>

<template>
  <UAlert
    v-if="list.length > 0" color="warning" variant="subtle" icon="i-lucide-circle-alert"
    :title="`${list.length === 1 ? '1 Beleg fehlt' : `${list.length} Belege fehlen`} in den Summen: Betrag in Euro noch nicht bekannt (${pendingText(list)})`">
    <template #description>
      <ul>
        <li v-for="p in list" :key="p.id">
          <NuxtLink :to="`/erp/incoming-invoice?id=${p.id}`" class="underline">{{ p.supplierName }} · {{ p.number }}</NuxtLink>
          vom {{ day(p.issueDate) }}: {{ currencyText(p.cents, p.currency) }}
        </li>
      </ul>
    </template>
  </UAlert>
</template>
