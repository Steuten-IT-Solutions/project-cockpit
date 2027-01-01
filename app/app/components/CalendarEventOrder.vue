<script setup lang="ts">
import { localParts } from '#shared/lib/calendar'
import { appointmentLabel, contractName, maybeBeforePeriodEnds } from '#shared/lib/signatures'
import type { CalendarEventDetail, CalendarEventOrder } from '#shared/types/calendar'

// Appointment card → order of a private customer. Before a paid appointment the customer confirms
// the order by link (pages/bestaetigen.vue); this sends it and shows how far it is. Companies see
// nothing here: with an hourly rate agreement they need no confirmation per appointment.
const props = defineProps<{ event: CalendarEventDetail }>()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const { time } = useFormat()
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()

const url = computed(() => `/api/calendar/event-order?id=${encodeURIComponent(props.event.id)}`)
/** The local day of the appointment: the price list may change until then. */
const day = computed(() => (props.event.allDay ? props.event.start.slice(0, 10) : localParts(props.event.start, timezone.value)[0]))
const { data, error, refresh } = useLazyFetch<CalendarEventOrder>(() => `${url.value}&series=${encodeURIComponent(props.event.seriesId ?? '')}&day=${day.value}`, { server: false })
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ')
const past = computed(() => props.event.end <= now())
/** A withdrawn order is over: a new one can be sent. */
const order = computed(() => data.value?.order ?? null)
const canSend = computed(() => !past.value && (order.value === null || order.value.withdrawnAt !== null))
const expired = computed(() => order.value?.linkExpiresAt != null && order.value.linkExpiresAt <= now())
/** The order names this appointment, but with another time than the calendar has now. */
const moved = computed(() => order.value !== null && data.value?.named === true && order.value.withdrawnAt === null && (order.value.appointmentStart !== props.event.start || order.value.appointmentAllDay !== props.event.allDay))
/** Confirmed, but without asking for an early start, and the withdrawal period may still run then. */
const tooEarly = computed(() => order.value?.signedAt != null && !order.value.earlyStart && order.value.withdrawnAt === null && maybeBeforePeriodEnds(props.event.start, order.value.signedAt))

const formOpen = ref(false)
/** The form starts with "Gehört zu Auftrag …". */
const existing = ref(false)
function openForm(belongs: boolean) {
  existing.value = belongs
  formOpen.value = true
}
async function sent() {
  formOpen.value = false
  await refresh()
}
async function newLink() {
  const s = order.value!
  if (await run('link', () => cockpitPost(`/api/erp/signatures/${s.id}/link`, { to: s.linkSentTo ?? data.value?.email ?? '' })) !== null) await refresh()
}
/** The unconfirmed order takes over the appointment's new time. */
async function takeTime() {
  if (await run('time', () => cockpitSend('PUT', url.value, { orderId: order.value!.id })) !== null) await refresh()
}
/** The appointment no longer belongs to the order; the order stays with its other appointments. */
async function unassign() {
  if (await run('unassign', () => cockpitSend('DELETE', url.value)) !== null) await refresh()
}
async function discard() {
  if (await run('discard', () => cockpitSend('DELETE', `/api/erp/signatures/${order.value!.id}`)) !== null) await refresh()
}
</script>

<template>
  <UAlert v-if="error" color="error" variant="subtle" :title="errorMessage(error)" />
  <section v-else-if="data?.consumer && (order || canSend)" class="space-y-3 rounded-md border border-default p-3" aria-label="Auftrag des Kunden">
    <template v-if="order">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="font-medium text-highlighted">
          {{ contractName(order) }}
        </p>
        <UBadge v-if="order.withdrawnAt" color="error" variant="subtle" icon="i-lucide-undo-2">
          Widerrufen
        </UBadge>
        <UBadge v-else-if="order.signedAt" color="success" variant="subtle" icon="i-lucide-circle-check">
          Bestätigt
        </UBadge>
        <UBadge v-else color="warning" variant="subtle" icon="i-lucide-clock">
          {{ order.linkSentAt === null ? 'Noch nicht unterschrieben' : expired ? 'Link abgelaufen' : 'Wartet auf Bestätigung' }}
        </UBadge>
      </div>
      <p class="break-words text-xs text-muted">
        <template v-if="order.withdrawnAt">
          Der Kunde hat am {{ time(order.withdrawnAt) }} widerrufen.
        </template>
        <template v-else-if="order.signedAt">
          {{ order.signerName }}, {{ time(order.signedAt) }} · {{ order.earlyStart ? 'Beginn sofort erlaubt' : 'Beginn erst nach der Widerrufsfrist' }}
        </template>
        <template v-else-if="order.linkSentAt">
          Link gesendet an {{ order.linkSentTo }}, {{ expired ? 'galt' : 'gilt' }} bis {{ time(order.linkExpiresAt) }}.
        </template>
        <template v-else>
          Noch kein Link gesendet.
        </template>
      </p>
      <UAlert v-if="tooEarly" color="warning" variant="subtle" icon="i-lucide-triangle-alert" title="Zum Termin kann die Widerrufsfrist noch laufen" description="Der Kunde hat keinen früheren Beginn verlangt. Arbeitest du trotzdem und er widerruft, bekommst du dafür kein Geld. Verschiebe den Termin oder kläre es vorher mit ihm." />
      <p v-if="moved && order.appointmentStart" class="text-xs text-warning">
        Im Auftrag steht noch der Termin am {{ appointmentLabel(order.appointmentStart, order.appointmentAllDay, timezone) }}.<template v-if="!order.signedAt">
          So kann der Kunde ihn nicht mehr bestätigen. Übernimm den neuen Termin und sende ihm einen neuen Link.
        </template>
      </p>
      <p v-if="data.others.length > 0" class="text-xs text-muted">
        Zu diesem Auftrag {{ data.others.length === 1 ? 'gehört auch der Termin am' : 'gehören auch die Termine am' }} {{ data.others.map(o => appointmentLabel(o.start, o.allDay, timezone)).join(', ') }}.
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton v-if="order.signedAt" size="sm" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="openFile(`/api/erp/signatures/${order.id}/file?part=signed`)">
          PDF
        </UButton>
        <template v-else>
          <UButton v-if="moved" size="sm" icon="i-lucide-calendar-check" :loading="busy === 'time'" @click="takeTime">
            Neuen Termin übernehmen
          </UButton>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-link" :loading="busy === 'link'" @click="newLink">
            {{ order.linkSentAt === null ? 'Link senden' : 'Neuen Link senden' }}
          </UButton>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-signature" :to="`/erp/sign?id=${order.id}`">
            Vor Ort unterschreiben
          </UButton>
          <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === 'discard'" @click="discard">
            Verwerfen
          </UButton>
        </template>
        <UButton v-if="data.others.length > 0 && !order.withdrawnAt" size="sm" color="neutral" variant="ghost" icon="i-lucide-unlink" :loading="busy === 'unassign'" @click="unassign">
          Zuordnung lösen
        </UButton>
      </div>
    </template>

    <template v-if="canSend">
      <template v-if="!formOpen">
        <div class="flex flex-wrap gap-2">
          <UButton icon="i-lucide-file-pen-line" variant="soft" @click="openForm(false)">
            Auftrag bestätigen lassen
          </UButton>
          <UButton v-if="data.orders.length > 0" icon="i-lucide-link-2" color="neutral" variant="outline" @click="openForm(true)">
            Gehört zu einem Auftrag
          </UButton>
        </div>
        <p class="text-xs text-muted">
          Für bezahlte Termine: Der Kunde liest Auftrag, AGB und Widerrufsbelehrung und bestätigt über einen Link oder unterschreibt auf deinem Gerät. Nicht nötig bei kostenlosen Gesprächen. Weitere Termine zur selben Arbeit ordnest du dem bestehenden Auftrag zu.
        </p>
      </template>
      <CalendarOrderForm v-else :event-id="event.id" :title="event.title" :state="data" cancel-label="Abbrechen" :existing="existing" @sent="sent" @cancel="formOpen = false" />
    </template>
  </section>
</template>
