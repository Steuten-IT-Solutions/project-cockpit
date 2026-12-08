<script setup lang="ts">
import { today } from '#shared/lib/erp'
import { KIND_ICONS, periodLabel } from '#shared/lib/calendar'
import type { CalendarCustomer, CalendarEvent } from '#shared/types/calendar'

// Customer page → "Anstehende Termine": the appointments in the user's own Microsoft 365 calendar
// that are linked to this customer (on "Mein Kalender"), from now on. A click opens the same card
// as in the calendar, where an own appointment can be changed or deleted; "Neuer Termin" opens
// the form with the customer already chosen. Loaded after the page, because it asks Microsoft.
const props = defineProps<{ customer: CalendarCustomer }>()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')

const { data, status, error, refresh } = useLazyFetch<{ events: CalendarEvent[], problem: string | null }>('/api/calendar/customer-events', {
  query: computed(() => ({ customerId: props.customer.id })),
  server: false,
})

const dialogs = useTemplateRef<{ openCard: (e: CalendarEvent) => void, openNew: (date: string, customer?: CalendarCustomer | null) => void }>('dialogs')
function openNew() {
  dialogs.value?.openNew(today(timezone.value), props.customer)
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-semibold text-highlighted">
          Anstehende Termine
        </h2>
        <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-plus" @click="openNew">
          Neuer Termin
        </UButton>
      </div>
    </template>
    <USkeleton v-if="status === 'pending' && !data" class="h-10 w-full" />
    <UAlert v-else-if="error" color="error" variant="subtle" :title="errorMessage(error)" />
    <UAlert v-else-if="data?.problem" color="warning" variant="subtle" :title="data.problem" />
    <p v-else-if="!data || data.events.length === 0" class="text-sm text-muted">
      Keine anstehenden Termine. Einen Termin ordnest du dem Kunden in „Mein Kalender“ auf der Terminkarte zu.
    </p>
    <ul v-else class="divide-y divide-default">
      <li v-for="e in data.events" :key="e.id">
        <button
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2.5 text-start transition hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary"
          @click="dialogs?.openCard(e)"
        >
          <span class="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary" aria-hidden="true">
            <UIcon :name="e.kind && e.kind in KIND_ICONS ? KIND_ICONS[e.kind as keyof typeof KIND_ICONS] : 'i-lucide-calendar-days'" class="size-[18px]" />
          </span>
          <span class="min-w-0 flex-1 text-sm">
            <strong class="block truncate">{{ e.title }}</strong>
            <span class="block truncate text-xs text-muted">{{ periodLabel(e.start, e.end, e.allDay, timezone) }}<span v-if="e.kind"> · {{ e.kind }}</span><span v-if="e.location"> · {{ e.location }}</span></span>
          </span>
        </button>
      </li>
    </ul>
    <CalendarEventDialogs ref="dialogs" @changed="refresh()" />
  </UCard>
</template>
