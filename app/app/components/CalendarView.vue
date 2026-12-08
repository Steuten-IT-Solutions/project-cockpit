<script setup lang="ts">
import { today } from '#shared/lib/erp'
import { addDays, dayLabel, localParts, mondayOf, periodLabel, weekLabel, weekNumber } from '#shared/lib/calendar'
import type { CalendarCustomer, CalendarDay, CalendarEvent, CalendarEventDetail } from '#shared/types/calendar'

// "Mein Kalender" → Ansicht: one week of the user's own Microsoft 365 calendar. On a phone the
// days stand below each other, on wide screens side by side. A click on an appointment opens its
// card (details loaded on demand); own appointments can be changed or deleted there, and
// "Neuer Termin" adds one. Blockers of the sync and invitations of others are only shown.
// Users with the sales role can also say which customer an appointment is for (kept in the
// cockpit, not in Outlook): in the form and directly on the card, invitations included.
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

// Customers: only for users who may open the customers (sales or super); the server checks it too.
const access = useAccess()
const linksCustomers = computed(() => access.can('sales'))
const customerChoices = ref<CalendarCustomer[] | null>(null)
/** Loads the customers once, when a form or card needs them. */
async function loadCustomers() {
  if (!linksCustomers.value || customerChoices.value !== null) return
  try {
    customerChoices.value = (await $fetch<{ customers: CalendarCustomer[] }>('/api/calendar/customers')).customers
  }
  catch (err) {
    notice.warn(`Kunden konnten nicht geladen werden: ${errorMessage(err)}`)
  }
}
/** The choices, plus the current customer should it be archived meanwhile (so its name still shows). */
function customerItems(current: CalendarCustomer | null) {
  const list = customerChoices.value ?? []
  const all = current !== null && !list.some(c => c.id === current.id) ? [current, ...list] : list
  return all.map(c => ({ label: c.name, value: c.id }))
}
/** Chooses or removes the customer of the open card right away (also for invitations of others). */
async function setCardCustomer(value: number | null | undefined) {
  const e = detail.value
  if (e === null) return
  const customerId = value ?? null
  // The clear button reports twice (cleared value and "clear"); one request is enough.
  if (customerId === (e.customer?.id ?? null) || busy.value === 'card-customer') return
  const result = await run('card-customer', () => cockpitSend('PUT', `/api/calendar/event-customer?id=${encodeURIComponent(e.id)}`, { customerId }))
  if (result !== null) {
    const chosen = customerChoices.value?.find(c => c.id === customerId) ?? null
    if (detail.value?.id === e.id) detail.value = { ...e, customer: chosen }
    await refresh()
  }
}
watch(cardOpen, (open) => {
  if (open) void loadCustomers()
})

// The appointment form, for "new" (editId null) and for changing an own appointment.
const { busy, run } = useAction()
const formOpen = ref(false)
const editId = ref<string | null>(null)
/** The appointment being changed belongs to a series ("Nicht im Kalender-Link" then applies to the whole series). */
const editInSeries = ref(false)
const EMPTY = {
  customerId: null as number | null,
  title: '', allDay: false, startDate: '', startTime: '09:00', endDate: '', endTime: '10:00', location: '', notes: '', showAs: 'busy', attendees: '', teams: false, feedExcluded: false,
  repeat: 'none', repeatInterval: 1, repeatDays: [] as string[], repeatEnd: 'never', repeatUntil: '', repeatCount: 10,
}
const form = reactive({ ...EMPTY, repeatDays: [] as string[] })
/** Text and attendees as loaded: only what was changed is sent, so formatting and Teams details of an untouched text stay. */
let loadedNotes = ''
let loadedAttendees = ''
/** The customer as loaded: sent only when changed. */
let loadedCustomerId: number | null = null
/** The customer of the appointment being changed (for its name, should it be archived). */
const editCustomer = ref<CalendarCustomer | null>(null)
const WEEKDAY_IDS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const WEEKDAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
/** Graph's weekday of a date ('monday' …). */
const weekdayOf = (date: string) => WEEKDAY_IDS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7]!
const repeatItems = [
  { label: 'Keine', value: 'none' }, { label: 'Täglich', value: 'daily' }, { label: 'Wöchentlich', value: 'weekly' },
  { label: 'Monatlich (gleicher Tag)', value: 'monthly' }, { label: 'Jährlich', value: 'yearly' },
]
const repeatEndItems = [{ label: 'Ohne Ende', value: 'never' }, { label: 'Am Datum', value: 'date' }, { label: 'Nach Anzahl', value: 'count' }]
const UNITS: Record<string, string> = { daily: 'Tag(e)', weekly: 'Woche(n)', monthly: 'Monat(e)', yearly: 'Jahr(e)' }
function toggleDay(day: string) {
  form.repeatDays = form.repeatDays.includes(day) ? form.repeatDays.filter(d => d !== day) : [...form.repeatDays, day]
}
const showAsItems = [
  { label: 'Gebucht', value: 'busy' }, { label: 'Mit Vorbehalt', value: 'tentative' }, { label: 'Frei', value: 'free' },
  { label: 'Abwesend', value: 'oof' }, { label: 'Woanders tätig', value: 'workingElsewhere' },
]
function openNew() {
  // Today when it is in the shown week, otherwise the Monday of the week.
  const date = todayDate.value >= monday.value && todayDate.value <= addDays(monday.value, 6) ? todayDate.value : monday.value
  editId.value = null
  editInSeries.value = false
  loadedNotes = ''
  loadedAttendees = ''
  loadedCustomerId = null
  editCustomer.value = null
  void loadCustomers()
  Object.assign(form, { ...EMPTY, startDate: date, endDate: date, repeatDays: [weekdayOf(date)], repeatUntil: addDays(date, 90) })
  formOpen.value = true
}
function openEdit() {
  const e = detail.value
  if (e === null) return
  const [startDate, startTime] = e.allDay ? [e.start.slice(0, 10), '09:00'] : localParts(e.start, timezone.value)
  const [endDate, endTime] = e.allDay ? [addDays(e.end.slice(0, 10), -1), '10:00'] : localParts(e.end, timezone.value)
  editId.value = e.id
  editInSeries.value = e.seriesId !== null
  loadedNotes = e.notes ?? ''
  loadedAttendees = e.attendees.flatMap(a => a.address ? [a.address] : []).join(', ')
  loadedCustomerId = e.customer?.id ?? null
  editCustomer.value = e.customer
  void loadCustomers()
  Object.assign(form, { ...EMPTY, customerId: loadedCustomerId, title: e.title === '(ohne Titel)' ? '' : e.title, allDay: e.allDay, startDate, startTime, endDate, endTime, location: e.location ?? '', notes: loadedNotes, showAs: e.showAs, attendees: loadedAttendees, feedExcluded: e.feedExcluded, repeatDays: [] })
  cardOpen.value = false
  formOpen.value = true
}
/** Moving the start date moves the end date by as many days, so the length stays. */
function setStartDate(value: string) {
  const old = form.startDate
  form.startDate = value
  // A weekly series on the old weekday only follows the start to its new weekday.
  if (/^\d{4}-\d{2}-\d{2}$/.test(old) && /^\d{4}-\d{2}-\d{2}$/.test(value) && form.repeatDays.length === 1 && form.repeatDays[0] === weekdayOf(old)) form.repeatDays = [weekdayOf(value)]
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && /^\d{4}-\d{2}-\d{2}$/.test(old) && /^\d{4}-\d{2}-\d{2}$/.test(form.endDate)) {
    form.endDate = addDays(form.endDate, Math.round((Date.parse(`${value}T12:00:00Z`) - Date.parse(`${old}T12:00:00Z`)) / 86400_000))
  }
}
async function save() {
  const editing = editId.value !== null
  const payload: Record<string, unknown> = {
    ...form,
    notes: editing && form.notes.trim() === loadedNotes.trim() ? undefined : form.notes,
    attendees: editing && form.attendees.trim() === loadedAttendees ? undefined : form.attendees,
    // Only sent when chosen or changed (and only by users who may link customers).
    customerId: !linksCustomers.value || (form.customerId ?? null) === loadedCustomerId ? undefined : form.customerId ?? null,
  }
  const result = editId.value === null
    ? await run('event', () => cockpitSend('POST', '/api/calendar/events', payload))
    : await run('event', () => cockpitSend('PUT', `/api/calendar/event?id=${encodeURIComponent(editId.value!)}`, payload))
  if (result !== null) {
    formOpen.value = false
    await refresh()
  }
}
/** Which delete button was pressed once and now asks "Wirklich …?". */
const confirmDelete = ref<'one' | 'series' | null>(null)
watch(cardOpen, () => {
  confirmDelete.value = null
})
async function removeEvent(what: 'one' | 'series') {
  const e = detail.value
  if (e === null) return
  if (confirmDelete.value !== what) {
    confirmDelete.value = what
    return
  }
  const url = `/api/calendar/event?id=${encodeURIComponent(e.id)}${what === 'series' ? '&series=1' : ''}`
  if (await run(`event-delete-${what}`, () => cockpitSend('DELETE', url)) !== null) {
    cardOpen.value = false
    await refresh()
  }
}
/** Removes a blocker (or all of its series) by hand; the sync remembers it and does not make it again. */
async function hideBlocker(what: 'one' | 'series') {
  const e = detail.value
  if (e === null) return
  if (confirmDelete.value !== what) {
    confirmDelete.value = what
    return
  }
  const url = `/api/calendar/blocker?id=${encodeURIComponent(e.id)}${what === 'series' ? '&series=1' : ''}`
  if (await run(`blocker-${what}`, () => cockpitSend('DELETE', url)) !== null) {
    cardOpen.value = false
    await refresh()
  }
}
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
              <span class="block break-words font-medium" :class="e.blockerOf ? 'text-muted' : 'text-highlighted'">{{ e.title }}</span>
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
            <UBadge v-if="detail?.feedExcluded" color="neutral" variant="subtle" icon="i-lucide-eye-off">
              Nicht im Kalender-Link
            </UBadge>
          </div>
          <dl class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
            <template v-if="linksCustomers && detail && !detail.blockerOf">
              <dt class="text-muted">
                Kunde
              </dt>
              <dd class="flex min-w-0 items-center gap-1">
                <USelectMenu
                  :model-value="detail.customer?.id ?? undefined"
                  :items="customerItems(detail.customer)"
                  value-key="value"
                  placeholder="Kunde zuordnen"
                  :search-input="{ placeholder: 'Kunde suchen …' }"
                  :clear="detail.customer !== null"
                  :loading="busy === 'card-customer' || customerChoices === null"
                  aria-label="Kunde"
                  class="min-w-0 flex-1"
                  @update:model-value="setCardCustomer($event as number | null | undefined)"
                  @clear="setCardCustomer(null)"
                />
                <UTooltip v-if="detail.customer" text="Kunde öffnen">
                  <UButton :to="`/erp/customer?id=${detail.customer.id}`" color="neutral" variant="ghost" icon="i-lucide-arrow-up-right" aria-label="Kunde öffnen" />
                </UTooltip>
              </dd>
            </template>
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
          <p v-if="detail?.editable && detail.attendees.length > 0" class="text-xs text-muted">
            Änderungen und Löschen gehen an die Teilnehmer (als Aktualisierung bzw. Absage).
          </p>
          <p v-if="linksCustomers && detail?.seriesId && !detail.blockerOf" class="text-xs text-muted">
            Der Kunde gilt für die ganze Serie.
          </p>
          <p v-if="detail?.editable && detail.occurrence" class="text-xs text-muted">
            Teil einer Serie: „Bearbeiten“ ändert nur diesen einen Termin. Die ganze Serie kannst du hier löschen; ändern in Outlook.
          </p>
          <p v-if="detail && !detail.editable && detail.blockerOf" class="text-xs text-muted">
            Blocker trägt der Kalender-Abgleich ein. Nimmst du an dem Termin nicht teil, entferne den Blocker: Der Abgleich legt ihn dann nicht wieder an (rückgängig unter „Abgleich“ → „Wieder anzeigen“).
          </p>
          <p v-else-if="detail && !detail.editable" class="text-xs text-muted">
            Einladung von jemand anderem: Darauf antwortest du in Outlook.
          </p>
          <USkeleton v-if="detailLoading" class="h-16 w-full" />
          <UAlert v-else-if="detailError" color="error" variant="subtle" :title="detailError" />
          <p v-else-if="detail?.notes" class="max-h-80 overflow-y-auto whitespace-pre-line break-words rounded-md bg-elevated p-3">
            {{ detail.notes }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full flex-wrap justify-end gap-2">
          <div v-if="detail?.blockerOf" class="me-auto flex flex-wrap gap-2">
            <UButton color="error" :variant="confirmDelete === 'one' ? 'solid' : 'outline'" icon="i-lucide-eye-off" :loading="busy === 'blocker-one'" @click="hideBlocker('one')">
              {{ confirmDelete === 'one' ? 'Wirklich entfernen?' : 'Blocker entfernen' }}
            </UButton>
            <UButton v-if="detail.blockerSeries" color="error" :variant="confirmDelete === 'series' ? 'solid' : 'outline'" icon="i-lucide-eye-off" :loading="busy === 'blocker-series'" @click="hideBlocker('series')">
              {{ confirmDelete === 'series' ? 'Ganze Serie wirklich entfernen?' : 'Für ganze Serie entfernen' }}
            </UButton>
          </div>
          <div v-if="detail?.editable" class="me-auto flex flex-wrap gap-2">
            <UButton color="error" :variant="confirmDelete === 'one' ? 'solid' : 'outline'" icon="i-lucide-trash-2" :loading="busy === 'event-delete-one'" @click="removeEvent('one')">
              {{ confirmDelete === 'one' ? 'Wirklich löschen?' : detail.seriesId ? 'Diesen löschen' : 'Löschen' }}
            </UButton>
            <UButton v-if="detail.seriesId" color="error" :variant="confirmDelete === 'series' ? 'solid' : 'outline'" icon="i-lucide-trash-2" :loading="busy === 'event-delete-series'" @click="removeEvent('series')">
              {{ confirmDelete === 'series' ? 'Ganze Serie wirklich löschen?' : 'Ganze Serie löschen' }}
            </UButton>
          </div>
          <UButton v-if="detail?.editable" color="neutral" variant="outline" icon="i-lucide-pencil" @click="openEdit">
            Bearbeiten
          </UButton>
          <UButton v-if="card?.link" :to="card.link" target="_blank" rel="noopener" color="neutral" variant="outline" icon="i-lucide-external-link">
            In Outlook öffnen
          </UButton>
          <UButton color="neutral" @click="cardOpen = false">
            Schließen
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="formOpen" :title="editId === null ? 'Neuer Termin' : 'Termin bearbeiten'">
      <template #body>
        <form id="calendar-event" class="space-y-3" @submit.prevent="save">
          <UFormField label="Titel" required>
            <UInput v-model="form.title" :maxlength="255" class="w-full" autofocus />
          </UFormField>
          <USwitch v-model="form.allDay" label="Ganztägig" />
          <div class="grid grid-cols-2 gap-3">
            <UFormField label="Beginn">
              <UInput :model-value="form.startDate" type="date" class="w-full" @update:model-value="setStartDate(String($event))" />
            </UFormField>
            <UFormField v-if="!form.allDay" label="Uhrzeit">
              <UInput v-model="form.startTime" type="time" class="w-full" />
            </UFormField>
            <UFormField label="Ende">
              <UInput v-model="form.endDate" type="date" :min="form.startDate" class="w-full" />
            </UFormField>
            <UFormField v-if="!form.allDay" label="Uhrzeit">
              <UInput v-model="form.endTime" type="time" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Ort">
            <UInput v-model="form.location" :maxlength="255" class="w-full" />
          </UFormField>
          <UFormField v-if="linksCustomers" label="Kunde" :help="editInSeries || form.repeat !== 'none' ? 'Gilt für die ganze Serie. Bleibt im Cockpit, Outlook sieht ihn nicht.' : 'Bleibt im Cockpit, Outlook sieht ihn nicht.'">
            <USelectMenu
              v-model="form.customerId"
              :items="customerItems(editCustomer)"
              value-key="value"
              placeholder="Kein Kunde"
              :search-input="{ placeholder: 'Kunde suchen …' }"
              :clear="form.customerId !== null"
              :loading="customerChoices === null"
              class="w-full"
              @clear="form.customerId = null"
            />
          </UFormField>
          <UFormField label="Teilnehmer" help="E-Mail-Adressen, mit Komma getrennt. Microsoft schickt ihnen die Einladung (bzw. beim Ändern eine Aktualisierung).">
            <UTextarea v-model="form.attendees" :rows="1" autoresize placeholder="name@beispiel.de, …" class="w-full" />
          </UFormField>
          <template v-if="editId === null">
            <USwitch v-model="form.teams" label="Teams-Besprechung" />
            <UFormField label="Wiederholung">
              <USelect v-model="form.repeat" :items="repeatItems" class="w-full" />
            </UFormField>
            <div v-if="form.repeat !== 'none'" class="space-y-3 rounded-md border border-default p-3">
              <UFormField :label="`Alle … ${UNITS[form.repeat]}`">
                <UInput v-model.number="form.repeatInterval" type="number" :min="1" :max="99" class="w-24" />
              </UFormField>
              <div v-if="form.repeat === 'weekly'" class="flex flex-wrap gap-1" role="group" aria-label="Wochentage">
                <UButton
                  v-for="(day, i) in WEEKDAY_IDS"
                  :key="day"
                  size="xs"
                  :variant="form.repeatDays.includes(day) ? 'solid' : 'outline'"
                  :color="form.repeatDays.includes(day) ? 'primary' : 'neutral'"
                  :aria-pressed="form.repeatDays.includes(day)"
                  @click="toggleDay(day)"
                >
                  {{ WEEKDAY_SHORT[i] }}
                </UButton>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <UFormField label="Ende der Serie">
                  <USelect v-model="form.repeatEnd" :items="repeatEndItems" class="w-full" />
                </UFormField>
                <UFormField v-if="form.repeatEnd === 'date'" label="Letzter Tag">
                  <UInput v-model="form.repeatUntil" type="date" :min="form.startDate" class="w-full" />
                </UFormField>
                <UFormField v-if="form.repeatEnd === 'count'" label="Anzahl Termine">
                  <UInput v-model.number="form.repeatCount" type="number" :min="1" :max="999" class="w-full" />
                </UFormField>
              </div>
            </div>
          </template>
          <UFormField label="Anzeigen als">
            <USelect v-model="form.showAs" :items="showAsItems" class="w-full" />
          </UFormField>
          <UCheckbox
            v-model="form.feedExcluded"
            label="Nicht im Kalender-Link"
            :description="editInSeries || form.repeat !== 'none'
              ? 'Die ganze Serie erscheint nicht in Kalendern, die deinen Kalender-Link abonniert haben (z. B. Google). Für Bookings blockt sie weiter.'
              : 'Der Termin erscheint nicht in Kalendern, die deinen Kalender-Link abonniert haben (z. B. Google). Für Bookings blockt er weiter.'"
          />
          <UFormField label="Notiz">
            <UTextarea v-model="form.notes" :rows="4" autoresize class="w-full" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="formOpen = false">
            Abbrechen
          </UButton>
          <UButton type="submit" form="calendar-event" :loading="busy === 'event'">
            Speichern
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
