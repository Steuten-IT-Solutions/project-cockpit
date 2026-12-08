<script setup lang="ts">
import { today } from '#shared/lib/erp'
import { addDays, dayLabel, KIND_ICONS, mondayOf, weekLabel, weekNumber } from '#shared/lib/calendar'
import type { CalendarDay, CalendarEvent } from '#shared/types/calendar'

// "Mein Kalender" → Ansicht: one week of the user's own Microsoft 365 calendar. On a phone the
// days stand below each other, on wide screens side by side. A click on an appointment opens its
// card (details loaded on demand); own appointments can be changed or deleted there, and
// "Neuer Termin" adds one (components/CalendarEventDialogs.vue). Blockers of the sync and
// invitations of others are only shown.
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

/** The company's public Microsoft Bookings page (same link as on the website), to look at or pass on. */
const BOOKINGS_URL = 'https://bookings.cloud.microsoft/book/termine@SteutenITSolutions.onmicrosoft.com/'
const notice = useNotice()
/** Copies the Bookings link to pass on; the icon shows a check for a moment. */
const bookingsCopied = ref(false)
async function copyBookings() {
  try {
    await navigator.clipboard.writeText(BOOKINGS_URL)
    bookingsCopied.value = true
    notice.ok('Link zur Buchungsseite kopiert.')
    setTimeout(() => {
      bookingsCopied.value = false
    }, 2000)
  }
  catch {
    notice.warn('Kopieren ging nicht. Öffne die Buchungsseite und kopiere die Adresse dort.')
  }
}

const { data, error, status, refresh } = await useFetch<{ mailbox: string, days: CalendarDay[] }>('/api/calendar/events', {
  query: computed(() => ({ from: monday.value, days: 7 })),
})

// Card and form of an appointment (shared with the customer page).
const dialogs = useTemplateRef<{ openCard: (e: CalendarEvent) => void, openNew: (date: string) => void }>('dialogs')
function openCard(e: CalendarEvent) {
  dialogs.value?.openCard(e)
}
function openNew() {
  // Today when it is in the shown week, otherwise the Monday of the week.
  const date = todayDate.value >= monday.value && todayDate.value <= addDays(monday.value, 6) ? todayDate.value : monday.value
  dialogs.value?.openNew(date)
}

/** The icon of an appointment's kind (Teams, Telefon, …), if it has one. */
const kindIcon = (kind: string | null) => (kind !== null && kind in KIND_ICONS ? KIND_ICONS[kind as keyof typeof KIND_ICONS] : null)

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
      <!-- Wraps into a second row on phones instead of running past the edge. -->
      <div class="flex flex-wrap items-center gap-1">
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-chevron-left" aria-label="Vorige Woche" @click="go(addDays(monday, -7))" />
        <UButton color="neutral" variant="outline" size="sm" @click="go(null)">
          Heute
        </UButton>
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-chevron-right" aria-label="Nächste Woche" @click="go(addDays(monday, 7))" />
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-refresh-cw" aria-label="Neu laden" :loading="status === 'pending'" @click="refresh()" />
        <UButton :to="BOOKINGS_URL" target="_blank" rel="noopener noreferrer" color="neutral" variant="outline" size="sm" icon="i-lucide-calendar-check">
          Buchungsseite
        </UButton>
        <UTooltip text="Link zur Buchungsseite kopieren">
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            :icon="bookingsCopied ? 'i-lucide-check' : 'i-lucide-copy'"
            aria-label="Link zur Buchungsseite kopieren"
            @click="copyBookings"
          />
        </UTooltip>
        <UButton size="sm" icon="i-lucide-plus" @click="openNew">
          Neuer Termin
        </UButton>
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
            <button
              type="button"
              class="block w-full rounded-md border px-2 py-1 text-start text-xs hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
              :class="tone(e)"
              @click="openCard(e)"
            >
              <span class="block tabular-nums text-muted">{{ times(e) }}</span>
              <span class="flex items-start gap-1 break-words font-medium" :class="e.blockerOf ? 'text-muted' : 'text-highlighted'"><UIcon v-if="kindIcon(e.kind)" :name="kindIcon(e.kind)!" class="mt-0.5 size-3 shrink-0" :aria-label="e.kind ?? undefined" /><span class="min-w-0">{{ e.title }}</span></span>
              <span v-if="e.location" class="block truncate text-muted">{{ e.location }}</span>
              <span v-if="e.customer" class="flex items-center gap-1 text-muted"><UIcon name="i-lucide-user-round" class="size-3 shrink-0" /><span class="truncate">{{ e.customer.name }}</span></span>
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p class="text-xs text-muted">
      Grau sind die Blocker aus deinen anderen Kalendern, gestrichelt Termine, die als „Frei“ markiert sind. Ein Klick zeigt die Einzelheiten; eigene Termine kannst du dort ändern oder löschen.
    </p>

    <CalendarEventDialogs ref="dialogs" @changed="refresh()" />
  </div>
</template>
