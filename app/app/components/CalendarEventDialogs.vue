<script setup lang="ts">
import { addDays, APPOINTMENT_KINDS, KIND_ICONS, localParts, locationLabel, locationLink, periodLabel } from '#shared/lib/calendar'
import { addressLine } from '#shared/lib/customerForm'
import type { CalendarCustomer, CalendarEvent, CalendarEventDetail, CalendarEventOrder, CalendarOrderEffect } from '#shared/types/calendar'
import type { Customer } from '#shared/types/erp'

// The card and the form of one appointment of the user's own Microsoft 365 calendar, used by
// "Mein Kalender" (components/CalendarView.vue) and by the customer page (upcoming appointments
// of a customer). The parent calls openCard() or openNew(); after a change the component emits
// "changed", so the parent reloads its list. Own appointments can be changed or deleted on the
// card; blockers of the sync and invitations of others are only shown. Users with the sales role
// can also say which customer an appointment is for (kept in the cockpit, not in Outlook): in
// the form and directly on the card, invitations included.
const emit = defineEmits<{ changed: [] }>()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const notice = useNotice()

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
const cardLocationLink = computed(() => (card.value === null ? null : locationLink(card.value.kind, card.value.location)))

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
/** Adds a customer just created in the select to the choices; gives its id, to choose it. */
function addChoice(c: Customer): number {
  customerChoices.value = [{ id: c.id, name: c.name, address: addressLine(c) }, ...(customerChoices.value ?? [])]
  return c.id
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
    emit('changed')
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
/** "Art" choices; NO_KIND stands for none (a select cannot hold null). */
const NO_KIND = 'none'
const kindItems = [{ label: 'Keine', value: NO_KIND }, ...APPOINTMENT_KINDS.map(k => ({ label: k, value: k, icon: KIND_ICONS[k] }))]
const kindIcon = (kind: string | null) => (kind !== null && kind in KIND_ICONS ? KIND_ICONS[kind as keyof typeof KIND_ICONS] : undefined)
const EMPTY = {
  kind: NO_KIND as string,
  customerId: null as number | null,
  title: '', allDay: false, startDate: '', startTime: '09:00', endDate: '', endTime: '10:00', location: '', notes: '', showAs: 'busy', attendees: '', teams: false, feedExcluded: false,
  repeat: 'none', repeatInterval: 1, repeatDays: [] as string[], repeatEnd: 'never', repeatUntil: '', repeatCount: 10,
}
const form = reactive({ ...EMPTY, repeatDays: [] as string[] })
/** Text and attendees as loaded: only what was changed is sent, so formatting and Teams details of an untouched text stay. */
let loadedNotes = ''
let loadedAttendees = ''
/** The kind as loaded: sent only when changed. */
let loadedKind = NO_KIND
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
/** Opens the form for a new appointment on a date; with a customer it is chosen already (customer page). */
function openNew(date: string, customer: CalendarCustomer | null = null) {
  editId.value = null
  editInSeries.value = false
  loadedNotes = ''
  loadedAttendees = ''
  loadedCustomerId = null
  loadedKind = NO_KIND
  editCustomer.value = customer
  void loadCustomers()
  Object.assign(form, { ...EMPTY, customerId: customer?.id ?? null, startDate: date, endDate: date, repeatDays: [weekdayOf(date)], repeatUntil: addDays(date, 90) })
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
  loadedKind = e.kind ?? NO_KIND
  editCustomer.value = e.customer
  void loadCustomers()
  Object.assign(form, { ...EMPTY, kind: loadedKind, customerId: loadedCustomerId, title: e.title === '(ohne Titel)' ? '' : e.title, allDay: e.allDay, startDate, startTime, endDate, endTime, location: e.location ?? '', notes: loadedNotes, showAs: e.showAs, attendees: loadedAttendees, feedExcluded: e.feedExcluded, repeatDays: [] })
  cardOpen.value = false
  formOpen.value = true
}
// A Teams meeting is of the kind "Teams" unless another kind was chosen, and a new appointment
// of the kind "Teams" becomes a Teams meeting (Microsoft makes the link).
watch(() => form.teams, (teams) => {
  if (teams && form.kind === NO_KIND) form.kind = 'Teams'
})
watch(() => form.kind, (kind) => {
  if (kind === 'Teams' && editId.value === null) form.teams = true
  proposeAddress()
})
watch(() => form.customerId, () => proposeAddress())
/** "Vor Ort" with a customer and no address yet: the customer's address is proposed. */
function proposeAddress() {
  if (form.kind !== 'Vor Ort' || form.location.trim() !== '' || form.customerId === null) return
  const address = customerChoices.value?.find(c => c.id === form.customerId)?.address
  if (address) form.location = address
}
/** Chooses the kind of the open card right away (also for invitations of others). */
async function setCardKind(value: string) {
  const e = detail.value
  if (e === null || value === (e.kind ?? NO_KIND)) return
  const kind = value === NO_KIND ? null : value
  if (await run('card-kind', () => cockpitSend('PUT', `/api/calendar/event-kind?id=${encodeURIComponent(e.id)}`, { kind })) !== null) {
    if (detail.value?.id === e.id) detail.value = { ...e, kind }
    emit('changed')
  }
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
    kind: form.kind === loadedKind ? undefined : form.kind === NO_KIND ? null : form.kind,
    // Only sent when chosen or changed (and only by users who may link customers).
    customerId: !linksCustomers.value || (form.customerId ?? null) === loadedCustomerId ? undefined : form.customerId ?? null,
  }
  const result = editId.value === null
    ? await run('event', () => cockpitSend<{ id: string }>('POST', '/api/calendar/events', payload))
    : await run('event', () => cockpitSend('PUT', `/api/calendar/event?id=${encodeURIComponent(editId.value!)}`, payload))
  if (result !== null) {
    const id = editId.value ?? (result as { id: string }).id
    formOpen.value = false
    emit('changed')
    if (typeof payload.customerId === 'number' && !formIsSeries() && !formIsPast()) await askForOrder(id, form.title)
  }
}

// Right after an appointment got a private customer: ask whether to send the order to confirm,
// so the appointment need not be opened again. Companies confirm nothing per appointment, and the
// order belongs to one appointment, so a series is not asked about (its appointments offer it on the card).
const question = ref<{ id: string, title: string, state: CalendarEventOrder } | null>(null)
const questionOpen = ref(false)
const formIsSeries = () => editInSeries.value || (editId.value === null && form.repeat !== 'none')
function formIsPast(): boolean {
  const [date, time] = localParts(new Date().toISOString().slice(0, 19).replace('T', ' '), timezone.value)
  return form.allDay ? form.endDate < date : `${form.endDate} ${form.endTime}` <= `${date} ${time}`
}
async function askForOrder(id: string, title: string) {
  try {
    const state = await $fetch<CalendarEventOrder>('/api/calendar/event-order', { query: { id, day: form.startDate } })
    if (!state.consumer || (state.order !== null && state.order.withdrawnAt === null)) return
    question.value = { id, title, state }
    questionOpen.value = true
  }
  catch (err) {
    // The appointment itself is saved; the card still offers the order.
    notice.warn(`Der Termin ist gespeichert, aber der Auftrag ließ sich nicht vorbereiten: ${errorMessage(err)}`)
  }
}
/** Which delete button was pressed once and now asks "Wirklich …?". */
const confirmDelete = ref<'one' | 'series' | null>(null)
/** What deleting does to the customer's order, told before the second click. */
const orderEffects = ref<string[]>([])
const EFFECTS: Record<CalendarOrderEffect['effect'], (o: CalendarOrderEffect) => string> = {
  none: () => '',
  discard: o => `${o.name} ist noch nicht bestätigt und wird mit verworfen. Der Link gilt dann nicht mehr.`,
  contract: o => `${o.name} ist bestätigt und gilt auch ohne Termin weiter. Kläre das mit ${o.customerName}.`,
  rename: o => `${o.name} nennt danach den nächsten Termin. Sende dem Kunden dann einen neuen Link.`,
}
/** False if it could not be found out; then nothing is deleted yet. */
async function loadOrderEffects(e: CalendarEventDetail, what: 'one' | 'series'): Promise<boolean> {
  orderEffects.value = []
  if (!linksCustomers.value) return true
  const result = await run(`event-delete-${what}`, () => $fetch<{ orders: CalendarOrderEffect[] }>('/api/calendar/event-orders', { query: { id: e.id, ...(what === 'series' ? { series: e.seriesId } : {}) } }))
  if (result === null) return false
  orderEffects.value = result.orders.map(o => EFFECTS[o.effect](o))
  return true
}
watch(cardOpen, () => {
  confirmDelete.value = null
  orderEffects.value = []
})
async function removeEvent(what: 'one' | 'series') {
  const e = detail.value
  if (e === null) return
  if (confirmDelete.value !== what) {
    if (await loadOrderEffects(e, what) && detail.value?.id === e.id) confirmDelete.value = what
    return
  }
  const url = `/api/calendar/event?id=${encodeURIComponent(e.id)}${what === 'series' ? '&series=1' : ''}`
  if (await run(`event-delete-${what}`, () => cockpitSend('DELETE', url)) !== null) {
    cardOpen.value = false
    emit('changed')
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
    emit('changed')
  }
}
const SHOW_AS: Record<string, string> = { free: 'Frei', tentative: 'Mit Vorbehalt', busy: 'Gebucht', oof: 'Abwesend', workingElsewhere: 'Woanders tätig' }

defineExpose({ openCard, openNew })
</script>

<template>
  <div>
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
            <template v-if="detail && !detail.blockerOf">
              <dt class="text-muted">
                Art
              </dt>
              <dd class="min-w-0">
                <USelect
                  :model-value="detail.kind ?? NO_KIND"
                  :items="kindItems"
                  :icon="kindIcon(detail.kind)"
                  :loading="busy === 'card-kind'"
                  aria-label="Art"
                  class="w-full"
                  @update:model-value="setCardKind(String($event))"
                />
              </dd>
            </template>
            <template v-if="linksCustomers && detail && !detail.blockerOf">
              <dt class="text-muted">
                Kunde
              </dt>
              <dd class="flex min-w-0 items-center gap-1">
                <CustomerPicker
                  :model-value="detail.customer?.id ?? null"
                  :items="customerItems(detail.customer)"
                  placeholder="Kunde zuordnen"
                  :clear="detail.customer !== null"
                  :loading="busy === 'card-customer' || customerChoices === null"
                  aria-label="Kunde"
                  class="min-w-0 flex-1"
                  @update:model-value="setCardCustomer($event)"
                  @clear="setCardCustomer(null)"
                  @created="setCardCustomer(addChoice($event))"
                />
                <UTooltip v-if="detail.customer" text="Kunde öffnen">
                  <UButton :to="`/erp/customer?id=${detail.customer.id}`" color="neutral" variant="ghost" icon="i-lucide-arrow-up-right" aria-label="Kunde öffnen" />
                </UTooltip>
              </dd>
            </template>
            <template v-if="card.location">
              <dt class="text-muted">
                {{ locationLabel(card.kind) }}
              </dt>
              <dd class="break-words">
                <!-- Telefon: opens the phone app; Vor Ort: the maps app. -->
                <ULink v-if="cardLocationLink" :to="cardLocationLink.href" :target="cardLocationLink.href.startsWith('https:') ? '_blank' : undefined" rel="noopener" class="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline" :aria-label="`${cardLocationLink.label}: ${card.location}`">
                  <UIcon :name="cardLocationLink.icon" class="size-4 shrink-0" />{{ card.location }}
                </ULink>
                <template v-else>
                  {{ card.location }}
                </template>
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
          <!-- Private customers confirm the order before a paid appointment. -->
          <CalendarEventOrder v-if="linksCustomers && detail && detail.customer && !detail.blockerOf" :key="`${detail.id}-${detail.customer.id}`" :event="detail" />
          <!-- Opens the Teams app where it is installed (Teams links are app links), else Teams in the browser. -->
          <UButton v-if="detail?.joinUrl" :to="detail.joinUrl" target="_blank" rel="noopener" icon="i-lucide-video" color="primary" variant="soft">
            In Teams beitreten
          </UButton>
          <p v-else-if="detail && card.kind === 'Teams' && !card.blockerOf" class="text-xs text-muted">
            Dieser Termin hat noch keinen Teams-Link. Bei eigenen Terminen: „Bearbeiten“ und speichern, dann fragt das Cockpit Microsoft nach einem; sonst in Outlook „Teams-Besprechung“ wählen.
          </p>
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
          <UAlert v-if="confirmDelete !== null && orderEffects.length > 0" color="warning" variant="subtle" icon="i-lucide-triangle-alert" title="Zu diesem Termin gibt es einen Auftrag" :description="orderEffects.join('\n')" class="w-full" :ui="{ description: 'whitespace-pre-line' }" />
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
          <UFormField label="Art" :help="editInSeries || form.repeat !== 'none' ? 'Gilt für die ganze Serie. Steht in Outlook als Kategorie.' : 'Steht in Outlook als Kategorie.'">
            <USelect v-model="form.kind" :items="kindItems" :icon="kindIcon(form.kind === NO_KIND ? null : form.kind)" class="w-full" />
          </UFormField>
          <UFormField v-if="form.kind !== 'Teams'" :label="locationLabel(form.kind === NO_KIND ? null : form.kind)">
            <UInput
              v-model="form.location"
              :maxlength="255"
              :type="form.kind === 'Telefon' ? 'tel' : 'text'"
              :placeholder="form.kind === 'Telefon' ? '+49 …' : form.kind === 'Vor Ort' ? 'Straße, PLZ Ort' : undefined"
              class="w-full"
            />
          </UFormField>
          <UFormField v-if="linksCustomers" label="Kunde" :help="editInSeries || form.repeat !== 'none' ? 'Gilt für die ganze Serie. Bleibt im Cockpit, Outlook sieht ihn nicht.' : 'Bleibt im Cockpit, Outlook sieht ihn nicht.'">
            <CustomerPicker
              v-model="form.customerId"
              :items="customerItems(editCustomer)"
              placeholder="Kein Kunde"
              :clear="form.customerId !== null"
              :loading="customerChoices === null"
              @clear="form.customerId = null"
              @created="form.customerId = addChoice($event)"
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

    <!-- Not closed by a tap outside: the answer is one of the buttons. -->
    <UModal v-model:open="questionOpen" title="Auftrag bestätigen lassen?" description="Der Termin ist gespeichert. Ist er bezahlt, bestätigt der Kunde den Auftrag mit AGB und Widerrufsbelehrung: per Link oder mit Unterschrift auf deinem Gerät." :dismissible="false">
      <template #body>
        <CalendarOrderForm v-if="question" :key="question.id" :event-id="question.id" :title="question.title" :state="question.state" cancel-label="Jetzt nicht" @sent="questionOpen = false" @cancel="questionOpen = false" />
        <p class="mt-3 text-xs text-muted">
          Nicht nötig bei kostenlosen Gesprächen. Gehört der Termin zu einem Auftrag, den der Kunde schon hat, wähle diesen oben aus. Du kannst den Auftrag auch später im Termin bestätigen lassen.
        </p>
      </template>
    </UModal>
  </div>
</template>
