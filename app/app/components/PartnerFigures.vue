<script setup lang="ts">
import { day, euro } from '#shared/lib/erp'
import type { PartnerFigures } from '#shared/lib/masterData'

// The key figures at the top of a customer's or supplier's page: what is open, what of it is
// overdue, and how many invoices there are.
defineProps<{ figures: PartnerFigures, openLabel: string }>()
</script>

<template>
  <div class="grid grid-cols-3 gap-3">
    <div class="min-w-0 rounded-xl border border-default p-3">
      <span class="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted"><UIcon name="i-lucide-hourglass" class="hidden size-4 shrink-0 sm:block" />{{ openLabel }}</span>
      <span class="mt-1 block truncate text-base font-semibold tabular-nums text-highlighted sm:text-xl">{{ euro(figures.openCents) }}</span>
      <span v-if="figures.pendingEuro" class="text-xs text-muted">dazu {{ figures.pendingEuro }}</span>
    </div>
    <div class="min-w-0 rounded-xl border border-default p-3">
      <span class="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted"><UIcon name="i-lucide-alarm-clock" class="hidden size-4 shrink-0 sm:block" :class="figures.overdueCents > 0 ? 'text-error' : ''" />Überfällig</span>
      <span class="mt-1 block truncate text-base font-semibold tabular-nums sm:text-xl" :class="figures.overdueCents > 0 ? 'text-error' : 'text-highlighted'">{{ euro(figures.overdueCents) }}</span>
    </div>
    <div class="min-w-0 rounded-xl border border-default p-3">
      <span class="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted"><UIcon name="i-lucide-receipt-text" class="hidden size-4 shrink-0 sm:block" />Rechnungen</span>
      <span class="mt-1 block truncate text-base font-semibold tabular-nums text-highlighted sm:text-xl">{{ figures.invoices }}</span>
      <span v-if="figures.lastDate" class="text-xs text-muted">zuletzt {{ day(figures.lastDate) }}</span>
    </div>
  </div>
</template>
