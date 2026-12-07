<script setup lang="ts">
import { today } from '#shared/lib/erp'
import { addDays, dayLabel, mondayOf, periodLabel, weekLabel, weekNumber } from '#shared/lib/calendar'
import type { CalendarDay, CalendarEvent, CalendarEventDetail } from '#shared/types/calendar'

// "Mein Kalender" → Ansicht: one week of the user's own Microsoft 365 calendar. On a phone the
// days stand below each other, on wide screens side by side. Read-only; a click on an
// appointment opens its card (details loaded on demand), from there it can be opened in Outlook.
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

// The appointment card: shows what the week already knows at once, the rest (text, people,
// meeting link) as soon as it is loaded.
const cardOpen = ref(false)
const selected = ref<CalendarEvent | null>(null)
const detail = ref<CalendarEventDetail | null>(null)
const detailError = ref<string | null>(null)
const detailLoading = ref(false)
let request = 0
async function openCard(e: CalendarEvent) {
  selected.value = e
  detail.value = null
  detailError.value = null
  cardOpen.value = true
  detailLoading.value = true
  const mine = ++request // a slow answer for an earlier click must not overwrite the current card
  try {
    const result = await $fetch<CalendarEventDetail>('/api/calendar/event', { query: { id: e.id } })
    if (mine === request) detail.value = result
  }
  catch (err) {
    if (mine === request) detailError.value = errorMessage(err)
  }
  finally {
    if (mine === request) detailLoading.value = false
  }
}
const card = computed<CalendarEvent | null>(() => detail.value ?? selected.value)
const SHOW_AS: Record<string, string> = { free: 'Frei', tentative: 'Mit Vorbehalt', busy: 'Gebucht', oof: 'Abwesend', workingElsewhere: 'Woanders tätig' }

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
            <button
              type="button"
              class="block w-full rounded-md border px-2 py-1 text-start text-xs hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
              :class="tone(e)"
              @click="openCard(e)"
            >
              <span class="block tabular-nums text-muted">{{ times(e) }}</span>
              <span class="block break-words font-medium" :class="e.blockerOf ? 'text-muted' : 'text-highlighted'">{{ e.title }}</span>
              <span v-if="e.location" class="block truncate text-muted">{{ e.location }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p class="text-xs text-muted">
      Grau sind die Blocker aus deinen anderen Kalendern, gestrichelt Termine, die als „Frei“ markiert sind. Ein Klick zeigt die Einzelheiten.
    </p>

    <UModal v-model:open="cardOpen" :title="card?.title ?? 'Termin'" :description="card ? periodLabel(card.start, card.end, card.allDay, timezone) : undefined">
      <template #body>
        <div v-if="card" class="space-y-4 text-sm">
          <div class="flex flex-wrap gap-1.5">
            <UBadge v-if="card.blockerOf" color="neutral" variant="subtle" icon="i-lucide-calendar-sync">
              Blocker aus „{{ card.blockerOf }}“
            </UBadge>
            <UBadge color="neutral" variant="outline">
              {{ SHOW_AS[card.showAs] ?? card.showAs }}
            </UBadge>
          </div>
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <template v-if="card.location">
              <dt class="text-muted">
                Ort
              </dt>
              <dd class="break-words">
                {{ card.location }}
              </dd>
            </template>
            <template v-if="detail?.organizer">
              <dt class="text-muted">
                Organisator
              </dt>
              <dd class="break-words">
                {{ detail.organizer }}
              </dd>
            </template>
            <template v-if="detail && detail.attendees.length > 0">
              <dt class="text-muted">
                Teilnehmer
              </dt>
              <dd>
                <ul class="space-y-0.5">
                  <li v-for="(a, i) in detail.attendees" :key="i" class="break-words">
                    {{ a.name }} <span class="text-muted">· {{ a.response }}</span>
                  </li>
                </ul>
              </dd>
            </template>
          </dl>
          <UButton v-if="detail?.joinUrl" :to="detail.joinUrl" target="_blank" rel="noopener" icon="i-lucide-video" color="primary" variant="soft">
            Besprechung beitreten
          </UButton>
          <USkeleton v-if="detailLoading" class="h-16 w-full" />
          <UAlert v-else-if="detailError" color="error" variant="subtle" :title="detailError" />
          <p v-else-if="detail?.notes" class="max-h-80 overflow-y-auto whitespace-pre-line break-words rounded-md bg-elevated p-3">
            {{ detail.notes }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton v-if="card?.link" :to="card.link" target="_blank" rel="noopener" color="neutral" variant="outline" icon="i-lucide-external-link">
            In Outlook öffnen
          </UButton>
          <UButton color="neutral" @click="cardOpen = false">
            Schließen
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
