<script setup lang="ts">
import { localParts } from '#shared/lib/calendar'
import { appointmentLabel, contractName, orderStatus } from '#shared/lib/signatures'
import type { Customer, OrderAppointment, SignatureDetail, SignaturePage } from '#shared/types/erp'

// One order without a quote (AU-…): what was ordered, whether the customer confirmed, and its
// appointments. ?id=new (&customer=) makes one. The customer confirms on pages/bestaetigen.vue
// or signs on pages/erp/sign.vue; from then on the order never changes.
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
const { data, refresh, error } = await useFetch<SignaturePage | { signature: SignatureDetail }>(() => (isNew.value ? '/api/erp/signatures' : `/api/erp/signatures/${encodeURIComponent(id.value)}`))
const order = computed(() => (data.value && 'signature' in data.value ? data.value.signature : null))
const choices = computed(() => (data.value && 'customers' in data.value ? data.value : null))
if (error.value || (order.value !== null && order.value.kind !== 'job')) {
  throw createError({ statusCode: 404, statusMessage: 'Diesen Auftrag gibt es nicht.', fatal: true })
}
useHead({ title: computed(() => `${order.value === null ? 'Neuer Auftrag' : contractName(order.value)} · Cockpit`) })
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const { time } = useFormat()
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()
const status = computed(() => (order.value === null ? null : orderStatus(order.value, new Date().toISOString().slice(0, 19).replace('T', ' '))))

const KINDS = [{ value: 'job' as const, label: 'Auftrag' }]
/** A customer just created in the form: added to the choices, without reloading the form. */
function customerCreated(c: Customer) {
  if (choices.value) data.value = { ...choices.value, customers: [c, ...choices.value.customers] }
}
/** The appointments are looked up in Microsoft 365, so they come after the rest. */
const { data: found, status: loading, refresh: refreshAppointments } = useLazyFetch<{ appointments: OrderAppointment[] }>(() => `/api/erp/signatures/${encodeURIComponent(id.value)}/appointments`, { server: false, immediate: false, watch: false })
// Only after mounting, so that server and browser first draw the same.
const loadAppointments = () => {
  if (order.value !== null && order.value.appointmentCount > 0) void refreshAppointments()
}
onMounted(loadAppointments)
watch(() => order.value?.id, loadAppointments)
const week = (a: OrderAppointment) => (a.allDay ? a.start.slice(0, 10) : localParts(a.start, timezone.value)[0])
const STATES = { there: '', gone: 'im Kalender gelöscht', unknown: 'im Kalender nicht geprüft' }

const to = ref('')
watch(() => order.value?.id, () => {
  to.value = order.value?.linkSentTo ?? order.value?.customerEmail ?? ''
}, { immediate: true })
async function sendLink() {
  if (await run('link', () => cockpitPost(`/api/erp/signatures/${id.value}/link`, { to: to.value })) !== null) await Promise.all([refresh(), refreshAppointments()])
}
async function sendCopy() {
  if (await run('copy', () => cockpitPost(`/api/erp/signatures/${id.value}/send`, { to: to.value })) !== null) await refresh()
}
const asking = ref(false)
async function discard() {
  if (!asking.value) {
    asking.value = true
    return
  }
  if (await run('discard', () => cockpitSend('DELETE', `/api/erp/signatures/${id.value}`)) !== null) await navigateTo('/erp/orders')
}
const file = (part: string) => openFile(`/api/erp/signatures/${id.value}/file?part=${part}`)
</script>

<template>
  <div v-if="data" class="space-y-4">
    <NuxtLink to="/erp/orders" class="text-sm text-muted hover:underline">
      ← Aufträge
    </NuxtLink>
    <template v-if="choices">
      <PageTitle>Neuer Auftrag</PageTitle>
      <UCard>
        <AgreementForm :data="choices" :kinds="KINDS" :customer-id="typeof route.query.customer === 'string' ? route.query.customer : ''" @created="navigateTo(`/erp/order?id=${$event}`, { replace: true })" @customer="customerCreated" />
      </UCard>
    </template>
    <template v-else-if="order && status">
      <div class="flex flex-wrap items-center gap-3">
        <PageTitle>{{ contractName(order) }}</PageTitle>
        <UBadge :color="status.color" variant="subtle" :icon="status.icon" :label="status.label" />
      </div>
      <div class="grid items-start gap-4 lg:grid-cols-2">
        <UCard>
          <dl class="space-y-3 text-sm">
            <div>
              <dt class="text-muted">
                Kunde
              </dt>
              <dd>
                <NuxtLink :to="`/erp/customer?id=${order.customerId}`" class="font-medium text-highlighted underline underline-offset-2">
                  {{ order.customerName }}
                </NuxtLink>
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Leistung
              </dt>
              <dd class="whitespace-pre-line break-words text-highlighted">
                {{ order.subject }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Preis
              </dt>
              <dd class="whitespace-pre-line break-words text-highlighted">
                {{ order.price }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Angelegt
              </dt>
              <dd>{{ time(order.createdAt) }}</dd>
            </div>
            <div v-if="order.signedAt">
              <dt class="text-muted">
                {{ order.channel === 'link' ? 'Per Link bestätigt' : 'Vor Ort unterschrieben' }}
              </dt>
              <dd>{{ order.signerName }}, {{ time(order.signedAt) }}</dd>
              <dd v-if="order.withdrawal" class="text-muted">
                {{ order.earlyStart ? 'Beginn sofort erlaubt' : 'Beginn erst nach der Widerrufsfrist (14 Tage)' }}
              </dd>
            </div>
            <div v-if="order.withdrawnAt">
              <dt class="text-muted">
                Widerrufen
              </dt>
              <dd class="font-medium text-error">
                {{ time(order.withdrawnAt) }}
              </dd>
            </div>
          </dl>
        </UCard>
        <div class="space-y-4">
          <UCard>
            <div class="flex flex-wrap gap-2">
              <UButton v-if="order.signedAt" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="file('signed')">
                Bestätigtes PDF
              </UButton>
              <template v-else>
                <UButton color="neutral" variant="outline" icon="i-lucide-file-text" :loading="fileBusy" @click="file('order')">
                  Auftrag ansehen
                </UButton>
                <UButton color="neutral" variant="outline" icon="i-lucide-signature" :to="`/erp/sign?id=${order.id}&from=order`">
                  Vor Ort unterschreiben
                </UButton>
              </template>
              <UButton v-if="order.signedAt && !order.withdrawnAt" color="neutral" variant="outline" icon="i-lucide-receipt-text" :to="`/erp/invoice?id=new&customer=${order.customerId}`">
                Rechnung schreiben
              </UButton>
            </div>
            <form class="mt-3 space-y-2" @submit.prevent="order.signedAt ? sendCopy() : sendLink()">
              <UInput v-model="to" type="email" required placeholder="kunde@example.org" aria-label="Empfänger" class="w-full" />
              <UButton v-if="order.signedAt" type="submit" color="neutral" variant="outline" icon="i-lucide-send" :loading="busy === 'copy'">
                Kopie senden
              </UButton>
              <UButton v-else type="submit" icon="i-lucide-link" :loading="busy === 'link'">
                {{ order.linkSentAt ? 'Neuen Link senden' : 'Link zum Bestätigen senden' }}
              </UButton>
            </form>
            <p v-if="!order.signedAt && order.linkSentAt" class="mt-2 text-xs text-muted">
              Zuletzt am {{ time(order.linkSentAt) }} an {{ order.linkSentTo }} gesendet, Link gültig bis {{ time(order.linkExpiresAt) }}.
            </p>
          </UCard>
          <UCard v-if="order.appointmentCount > 0">
            <template #header>
              <h2 class="font-semibold text-highlighted">
                {{ order.appointmentCount === 1 ? 'Termin' : 'Termine' }}
              </h2>
            </template>
            <USkeleton v-if="!found && loading !== 'error'" class="h-8 w-full" />
            <ul v-else class="space-y-2 text-sm">
              <li v-for="a in found?.appointments ?? []" :key="a.key" class="flex flex-wrap items-center gap-x-2">
                <NuxtLink :to="`/calendar?week=${week(a)}`" class="text-highlighted underline underline-offset-2">
                  {{ appointmentLabel(a.start, a.allDay, timezone) }}
                </NuxtLink>
                <span v-if="a.named && order.appointmentCount > 1" class="text-xs text-muted">steht im Auftrag</span>
                <span v-if="STATES[a.state]" class="text-xs" :class="a.state === 'gone' ? 'text-warning' : 'text-muted'">{{ STATES[a.state] }}</span>
              </li>
            </ul>
            <p v-if="order.signedAt === null" class="mt-3 text-xs text-muted">
              Löschst du den letzten Termin, wird der Auftrag mit verworfen.
            </p>
          </UCard>
          <UCard v-if="!order.signedAt">
            <UButton color="error" :variant="asking ? 'solid' : 'outline'" icon="i-lucide-trash-2" :loading="busy === 'discard'" @click="discard">
              {{ asking ? 'Wirklich verwerfen?' : 'Auftrag verwerfen' }}
            </UButton>
            <p class="mt-2 text-xs text-muted">
              Der Link gilt dann nicht mehr. Die Nummer wird nicht neu vergeben.
            </p>
          </UCard>
        </div>
      </div>
    </template>
  </div>
</template>
