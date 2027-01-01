<script setup lang="ts">
import { appointmentLabel, contractName, maybeBeforePeriodEnds, RATE_SUBJECT } from '#shared/lib/signatures'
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
const { data, error, refresh } = useLazyFetch<CalendarEventOrder>(() => `${url.value}&series=${encodeURIComponent(props.event.seriesId ?? '')}`, { server: false })
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ')
const past = computed(() => props.event.end <= now())
/** A withdrawn order is over: a new one can be sent. */
const order = computed(() => data.value?.order ?? null)
const canSend = computed(() => !past.value && (order.value === null || order.value.withdrawnAt !== null))
const expired = computed(() => order.value?.linkExpiresAt != null && order.value.linkExpiresAt <= now())
/** The customer read another time than the calendar has now. */
const moved = computed(() => order.value !== null && order.value.withdrawnAt === null && (order.value.appointmentStart !== props.event.start || order.value.appointmentAllDay !== props.event.allDay))
/** Confirmed, but without asking for an early start, and the withdrawal period may still run then. */
const tooEarly = computed(() => order.value?.signedAt != null && !order.value.earlyStart && order.value.withdrawnAt === null && maybeBeforePeriodEnds(props.event.start, order.value.signedAt))

const form = ref<{ subject: string, price: string, to: string } | null>(null)
function openForm() {
  form.value = { subject: props.event.title === '(ohne Titel)' ? RATE_SUBJECT : props.event.title, price: data.value?.price ?? '', to: data.value?.email ?? '' }
}
async function send() {
  if (await run('send', () => cockpitPost(url.value, { ...form.value })) === null) return
  form.value = null
  await refresh()
}
async function newLink() {
  const s = order.value!
  if (await run('link', () => cockpitPost(`/api/erp/signatures/${s.id}/link`, { to: s.linkSentTo ?? data.value?.email ?? '' })) !== null) await refresh()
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
          {{ expired ? 'Link abgelaufen' : 'Wartet auf Bestätigung' }}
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
          Verwirf ihn und sende einen neuen, damit der Kunde den richtigen Termin liest.
        </template>
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton v-if="order.signedAt" size="sm" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="openFile(`/api/erp/signatures/${order.id}/file?part=signed`)">
          PDF
        </UButton>
        <template v-else>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-link" :loading="busy === 'link'" @click="newLink">
            Neuen Link senden
          </UButton>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-signature" :to="`/erp/sign?id=${order.id}`">
            Vor Ort unterschreiben
          </UButton>
          <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === 'discard'" @click="discard">
            Verwerfen
          </UButton>
        </template>
      </div>
    </template>

    <template v-if="canSend">
      <template v-if="form === null">
        <UButton icon="i-lucide-file-pen-line" variant="soft" @click="openForm">
          Auftrag bestätigen lassen
        </UButton>
        <p class="text-xs text-muted">
          Für bezahlte Termine: Der Kunde bekommt Auftrag, AGB und Widerrufsbelehrung per E-Mail und bestätigt vor dem Termin über einen Link. Nicht nötig bei kostenlosen Gesprächen und weiteren Terminen zum selben Auftrag.
        </p>
      </template>
      <form v-else class="space-y-3" @submit.prevent="send">
        <UFormField label="Leistung" required help="Das liest der Kunde. Den Termin trägt das Cockpit ein.">
          <UTextarea v-model="form.subject" :rows="2" :maxlength="2000" autoresize class="w-full" />
        </UFormField>
        <UFormField label="Preis" required :help="data.price === null ? 'Mit diesem Kunden ist noch kein Stundensatz vereinbart. Trag hier den Stundensatz oder Endpreis ein.' : 'Der vereinbarte Stundensatz. Die Dauer musst du nicht angeben.'">
          <UTextarea v-model="form.price" :rows="2" :maxlength="500" autoresize placeholder="z. B. 90,00 € je Stunde, abgerechnet auf die Minute genau" class="w-full" />
        </UFormField>
        <UFormField label="E-Mail" required>
          <UInput v-model="form.to" type="email" required class="w-full" />
        </UFormField>
        <div class="flex flex-wrap gap-2">
          <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'">
            Link senden
          </UButton>
          <UButton color="neutral" variant="ghost" @click="form = null">
            Abbrechen
          </UButton>
        </div>
      </form>
    </template>
  </section>
</template>
