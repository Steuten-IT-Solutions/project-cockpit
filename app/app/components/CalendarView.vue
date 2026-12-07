<script setup lang="ts">
import { today } from '#shared/lib/erp'
import { addDays, dayLabel, mondayOf, weekLabel, weekNumber } from '#shared/lib/calendar'
import type { CalendarDay } from '#shared/types/calendar'

// "Mein Kalender" → Ansicht: one week of the user's own Microsoft 365 calendar. On a phone the
// days stand below each other, on wide screens side by side. Read-only; a click on an
// appointment opens it in Outlook on the web.
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const todayDate = computed(() => today(timezone.value))

// The shown week is kept in the address (?week=2026-12-07), so a reload stays on it.
const route = useRoute()
const monday = computed(() => {
  const week = typeof route.query.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.week) ? route.query.week : todayDate.value
  return mondayOf(week)
})
function go(week: string | null) {
  navigateTo({ query: { ...route.query, week: week ?? undefined } }, { replace: true })
}

const { data, error, status, refresh } = await useFetch<{ mailbox: string, days: CalendarDay[] }>('/api/calendar/events', {
  query: computed(() => ({ from: monday.value, days: 7 })),
})

/** Colors by Outlook's "Anzeigen als"; blockers of the sync are grey. */
function tone(e: CalendarDay['events'][number]): string {
  if (e.blockerOf !== null) return 'border-default bg-elevated text-muted'
  if (e.showAs === 'free' || e.showAs === 'workingElsewhere') return 'border-dashed border-default text-muted'
  if (e.showAs === 'tentative') return 'border-primary/40 bg-primary/5'
  if (e.showAs === 'oof') return 'border-warning/50 bg-warning/10'
  return 'border-primary/50 bg-primary/10'
}
function times(e: CalendarDay['events'][number]): string {
  if (e.allDay) return 'ganztägig'
  if (e.from === null && e.to === null) return 'ganzer Tag'
  return `${e.from ?? '…'}–${e.to ?? '…'}`
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p class="font-semibold text-highlighted">
          {{ weekLabel(monday) }}
        </p>
        <p class="text-xs text-muted">
          KW {{ weekNumber(monday) }}<span v-if="data?.mailbox"> · {{ data.mailbox }}</span>
        </p>
      </div>
      <div class="flex items-center gap-1">
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-chevron-left" aria-label="Vorige Woche" @click="go(addDays(monday, -7))" />
        <UButton color="neutral" variant="outline" size="sm" @click="go(null)">
          Heute
        </UButton>
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-chevron-right" aria-label="Nächste Woche" @click="go(addDays(monday, 7))" />
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-refresh-cw" aria-label="Neu laden" :loading="status === 'pending'" @click="refresh()" />
      </div>
    </div>

    <UAlert v-if="error" color="error" variant="subtle" :title="errorMessage(error)" />

    <div v-else-if="data" class="grid gap-2 lg:grid-cols-7">
      <section
        v-for="d in data.days"
        :key="d.date"
        class="min-h-0 rounded-xl border p-2 lg:min-h-48"
        :class="d.date === todayDate ? 'border-primary/60 bg-primary/5' : 'border-default'"
      >
        <h3 class="mb-1.5 text-xs font-medium" :class="d.date === todayDate ? 'text-primary' : 'text-muted'">
          {{ dayLabel(d.date) }}<span v-if="d.date === todayDate"> · heute</span>
        </h3>
        <p v-if="d.events.length === 0" class="text-xs text-dimmed">
          frei
        </p>
        <ul class="space-y-1.5">
          <li v-for="e in d.events" :key="`${d.date}-${e.id}`">
            <component
              :is="e.link ? 'a' : 'div'"
              :href="e.link ?? undefined"
              :target="e.link ? '_blank' : undefined"
              :rel="e.link ? 'noopener' : undefined"
              class="block rounded-md border px-2 py-1 text-xs"
              :class="[tone(e), e.link ? 'hover:border-primary' : '']"
            >
              <span class="block tabular-nums text-muted">{{ times(e) }}</span>
              <span class="block break-words font-medium" :class="e.blockerOf ? 'text-muted' : 'text-highlighted'">{{ e.title }}</span>
              <span v-if="e.location" class="block truncate text-muted">{{ e.location }}</span>
            </component>
          </li>
        </ul>
      </section>
    </div>
    <p class="text-xs text-muted">
      Grau sind die Blocker aus deinen anderen Kalendern, gestrichelt Termine, die als „Frei“ markiert sind. Ein Klick öffnet den Termin in Outlook.
    </p>
  </div>
</template>
