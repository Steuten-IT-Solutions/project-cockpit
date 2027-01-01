<script setup lang="ts">
import { day, euro, percentText, quantity, UNITS } from '#shared/lib/erp'
import { appointmentLabel, contractName, type Delivery, EARLY_START, EMAIL_CONSENT, futureSentence, orderSentence, ordersNothing, RATE_BILLING, rateSentences, receiptSentence, type Stroke, strokesFrom, termsSentence } from '#shared/lib/signatures'
import { localParts } from '#shared/lib/calendar'
import type { SignatureDetail } from '#shared/types/erp'

// The customer reads and signs here, on the user's phone or tablet. The page talks to the
// customer ("Sie") and has no menu (layouts/plain.vue). See server/lib/erp/signatures.ts.
definePageMeta({ layout: 'plain' })
const route = useRoute()
const id = computed(() => String(route.query.id ?? ''))
const { data, refresh, error } = await useFetch<{ signature: SignatureDetail }>(() => `/api/erp/signatures/${encodeURIComponent(id.value)}`)
if (error.value) {
  throw createError({ statusCode: 404, statusMessage: 'Diese Unterschrift gibt es nicht.', fatal: true })
}
const s = computed(() => data.value!.signature)
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()
const { time } = useFormat()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const title = computed(() => {
  const d = s.value.facts.document
  if (d !== null) return `${d.kind === 'quote' ? 'Angebot' : 'Auftrag'} ${d.number}`
  return s.value.kind === 'job' ? contractName(s.value) : s.value.kind === 'rate' ? 'Stundensatz-Vereinbarung' : 'Allgemeine Geschäftsbedingungen'
})
useHead({ title: computed(() => `${title.value} unterschreiben`) })

const file = (part: string) => openFile(`/api/erp/signatures/${id.value}/file?part=${part}`)
const papers = computed(() => [
  ...(s.value.documentId !== null ? [{ part: 'document', label: title.value, icon: 'i-lucide-file-text' }] : []),
  ...(s.value.kind === 'job' || s.value.kind === 'rate' ? [{ part: 'order', label: s.value.kind === 'rate' ? 'Vereinbarung' : 'Auftrag', icon: 'i-lucide-file-text' }] : []),
  ...(s.value.termsDate !== null ? [{ part: 'terms', label: 'AGB', icon: 'i-lucide-scale' }] : []),
  ...(s.value.withdrawal ? [{ part: 'withdrawal', label: 'Widerrufsbelehrung', icon: 'i-lucide-undo-2' }] : []),
])

// Nothing is ticked beforehand: each of these must be the customer's own decision.
const form = reactive({
  delivery: null as Delivery | null, termsFuture: false, earlyStart: false,
  signerName: s.value.withdrawal ? s.value.customerName : '', place: s.value.customerCity,
})
const strokes = ref<Stroke[]>([])
const receiptStrokes = ref<Stroke[]>([])
const mailTo = ref(s.value.papersSentTo ?? s.value.customerEmail ?? '')
async function sendMail() {
  if (await run('send', () => cockpitPost(`/api/erp/signatures/${id.value}/send`, { to: mailTo.value })) !== null) await refresh()
}

/** What is still missing, in the order of the page; null when the customer can sign. */
const missing = computed(() => {
  if (s.value.withdrawal) {
    if (form.delivery === null) return 'Bitte wählen Sie, wie Sie die Unterlagen bekommen.'
    if (form.delivery === 'email' && s.value.papersSentAt === null) return 'Bitte lassen Sie sich die Unterlagen zuerst per E-Mail schicken.'
  }
  if (form.signerName.trim() === '' || form.place.trim() === '') return 'Bitte tragen Sie Name und Ort ein.'
  if (strokesFrom(strokes.value) === null) return 'Bitte unterschreiben Sie im Feld.'
  if (s.value.withdrawal && strokesFrom(receiptStrokes.value) === null) return 'Bitte unterschreiben Sie auch für den Empfang der Widerrufsbelehrung.'
  return null
})
async function sign() {
  const result = await run('sign', () => cockpitPost(`/api/erp/signatures/${id.value}/sign`, { ...form, strokes: strokes.value, receiptStrokes: receiptStrokes.value }))
  if (result === null) return
  await refresh()
  window.scrollTo({ top: 0 })
}
// Back to the order if it was opened there; an order for an appointment else came from the calendar, so back to its week.
const back = computed(() => (s.value.kind === 'job' && (route.query.from === 'order' || s.value.appointmentStart === null) ? `/erp/order?id=${s.value.id}` : s.value.appointmentStart !== null ? `/calendar?week=${s.value.appointmentAllDay ? s.value.appointmentStart.slice(0, 10) : localParts(s.value.appointmentStart, timezone.value)[0]}` : s.value.documentId !== null ? `/erp/sales-document?id=${s.value.documentId}` : `/erp/signatures?customer=${s.value.customerId}`))
</script>

<template>
  <div v-if="s.signedAt" class="space-y-4">
    <!-- Signed: thank the customer; the buttons below are for the user again. -->
    <UCard>
      <div class="flex flex-col items-center gap-3 py-6 text-center">
        <UIcon name="i-lucide-circle-check" class="size-14 text-success" />
        <h1 class="text-xl font-semibold text-highlighted">
          Vielen Dank!
        </h1>
        <p class="text-muted">
          {{ title }}: {{ s.channel === 'link' ? 'bestätigt' : 'unterschrieben' }} von {{ [s.signerName, s.place].filter(Boolean).join(', ') }}, {{ time(s.signedAt) }} Uhr.
          <template v-if="s.copySentAt">
            Die Kopie ist per E-Mail unterwegs.
          </template>
        </p>
      </div>
    </UCard>
    <UCard>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-file-check" color="neutral" variant="outline" :loading="fileBusy" @click="file('signed')">
          Unterschriebenes PDF
        </UButton>
        <UButton :to="back" icon="i-lucide-arrow-left" color="neutral" variant="ghost">
          {{ s.appointmentStart ? 'Zurück zum Kalender' : 'Zurück ins ERP' }}
        </UButton>
      </div>
      <form class="mt-4 flex flex-col gap-2 sm:flex-row" @submit.prevent="sendMail">
        <UInput v-model="mailTo" type="email" placeholder="kunde@example.org" aria-label="E-Mail für die Kopie" class="w-full sm:flex-1" />
        <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'">
          {{ s.copySentAt ? 'Kopie noch einmal senden' : 'Kopie senden' }}
        </UButton>
      </form>
      <p v-if="s.delivery === 'paper' && !s.copySentAt" class="mt-2 text-xs text-muted">
        Ohne Zustimmung zur E-Mail steht Privatkunden die Kopie des unterschriebenen Vertrags auf Papier zu.
      </p>
    </UCard>
  </div>

  <form v-else class="space-y-4" @submit.prevent="sign">
    <div class="flex items-start justify-between gap-3">
      <div>
        <h1 class="text-xl font-semibold text-highlighted">
          {{ title }}
        </h1>
        <p class="text-sm text-muted">
          für {{ s.customerName }}<span v-if="s.document"> · vom {{ day(s.document.issueDate) }}</span>
        </p>
      </div>
      <UButton :to="back" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Abbrechen" />
    </div>

    <UCard v-if="s.document">
      <ul class="divide-y divide-default text-sm">
        <li v-for="(l, i) in s.document.lines" :key="i" class="py-2">
          <strong>{{ l.name }}</strong>
          <p v-if="l.description" class="whitespace-pre-line text-muted">
            {{ l.description }}
          </p>
          <p class="text-xs text-muted">
            {{ quantity(l.quantityMilli) }} {{ UNITS[l.unit] }} × {{ euro(l.unitPriceCents) }}<span v-if="l.discountBp > 0"> · {{ percentText(l.discountBp) }} % Rabatt</span>
          </p>
        </li>
      </ul>
      <p class="mt-2 text-right text-lg font-semibold text-highlighted">
        Gesamt {{ euro(s.document.grossCents) }}
      </p>
    </UCard>
    <UCard v-else-if="s.kind === 'job' || s.kind === 'rate'">
      <dl class="space-y-3 text-sm">
        <div>
          <dt class="font-semibold text-highlighted">
            {{ s.kind === 'rate' ? 'Gilt für' : 'Leistung' }}
          </dt>
          <dd class="whitespace-pre-line">
            {{ s.subject }}
          </dd>
        </div>
        <div v-if="s.appointmentStart">
          <dt class="font-semibold text-highlighted">
            Termin
          </dt>
          <dd>{{ appointmentLabel(s.appointmentStart, s.appointmentAllDay, timezone) }}</dd>
        </div>
        <div>
          <dt class="font-semibold text-highlighted">
            {{ s.kind === 'rate' ? 'Stundensatz' : 'Preis' }}
          </dt>
          <dd class="whitespace-pre-line">
            {{ s.price }}
          </dd>
        </div>
        <div v-if="s.kind === 'rate'">
          <dt class="font-semibold text-highlighted">
            Abrechnung
          </dt>
          <dd>{{ RATE_BILLING }}</dd>
        </div>
        <div>
          <dt class="font-semibold text-highlighted">
            Zahlung
          </dt>
          <dd>Auf Rechnung, zahlbar innerhalb von {{ s.paymentDays }} Tagen.</dd>
        </div>
      </dl>
    </UCard>

    <UCard>
      <h2 class="font-semibold text-highlighted">
        Unterlagen
      </h2>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton v-for="p in papers" :key="p.part" :icon="p.icon" color="neutral" variant="outline" :loading="fileBusy" @click="file(p.part)">
          {{ p.label }} lesen
        </UButton>
      </div>
      <!-- Consumers must have the papers before they sign: on paper, or by e-mail if they agree. -->
      <fieldset v-if="s.withdrawal" class="mt-4 space-y-3 text-sm">
        <legend class="font-medium text-highlighted">
          Wie möchten Sie die Unterlagen bekommen?
        </legend>
        <label class="flex items-start gap-3">
          <input v-model="form.delivery" type="radio" name="delivery" value="email" class="mt-0.5 size-5 shrink-0 accent-primary">
          <span>Per E-Mail. {{ EMAIL_CONSENT }}</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.delivery" type="radio" name="delivery" value="paper" class="mt-0.5 size-5 shrink-0 accent-primary">
          <span>Auf Papier. Ich habe alle oben genannten Unterlagen ausgedruckt bekommen.</span>
        </label>
      </fieldset>
      <div v-if="!s.withdrawal || form.delivery === 'email'" class="mt-4 space-y-2">
        <div class="flex flex-col gap-2 sm:flex-row">
          <UInput v-model="mailTo" type="email" placeholder="name@example.org" aria-label="E-Mail für die Unterlagen" class="w-full sm:flex-1" @keydown.enter.prevent="sendMail" />
          <UButton type="button" icon="i-lucide-send" :color="s.papersSentAt ? 'neutral' : 'primary'" :variant="s.papersSentAt ? 'outline' : 'solid'" :loading="busy === 'send'" @click="sendMail">
            {{ s.papersSentAt ? 'Noch einmal senden' : 'Unterlagen senden' }}
          </UButton>
        </div>
        <p v-if="s.papersSentAt" class="flex items-center gap-1.5 text-sm text-success">
          <UIcon name="i-lucide-check" class="size-4" />Gesendet an {{ s.papersSentTo }}
        </p>
      </div>
    </UCard>

    <UCard>
      <h2 class="font-semibold text-highlighted">
        {{ ordersNothing(s.kind) ? 'Vereinbarung' : 'Ihr Auftrag' }}
      </h2>
      <div class="mt-3 space-y-3 text-sm">
        <p v-if="orderSentence(s.facts)">
          {{ orderSentence(s.facts) }}
        </p>
        <p v-if="termsSentence(s.facts)">
          {{ termsSentence(s.facts) }}
        </p>
        <template v-if="ordersNothing(s.kind)">
          <p>{{ futureSentence(s.facts) }}</p>
          <p v-for="text in rateSentences(s.facts)" :key="text">
            {{ text }}
          </p>
        </template>
        <label v-else-if="s.termsDate && !s.termsAgreedAt" class="flex items-start gap-3">
          <input v-model="form.termsFuture" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-primary">
          <span>{{ futureSentence(s.facts) }} <span class="text-muted">(freiwillig)</span></span>
        </label>
        <label v-if="s.withdrawal" class="flex items-start gap-3">
          <input v-model="form.earlyStart" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-primary">
          <span>{{ EARLY_START.join(' ') }} <span class="text-muted">(freiwillig; ohne diese Erklärung beginnen wir erst nach 14 Tagen)</span></span>
        </label>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <UFormField label="Vor- und Nachname" required>
          <UInput v-model="form.signerName" :maxlength="150" autocomplete="off" class="w-full" />
        </UFormField>
        <UFormField label="Ort" required>
          <UInput v-model="form.place" :maxlength="100" autocomplete="off" class="w-full" />
        </UFormField>
      </div>
      <div class="mt-4">
        <SignaturePad v-model="strokes" label="Unterschrift" />
      </div>
    </UCard>

    <UCard v-if="s.withdrawal && form.delivery">
      <h2 class="font-semibold text-highlighted">
        Empfang der Widerrufsbelehrung
      </h2>
      <p class="my-3 text-sm">
        {{ receiptSentence(form.delivery) }}
      </p>
      <SignaturePad v-model="receiptStrokes" label="Unterschrift für den Empfang" />
    </UCard>

    <div class="space-y-2">
      <!-- Always two lines high: if the line vanished while the customer draws, the page would jump
           under the finger and spoil the signature. -->
      <p class="min-h-10 text-sm text-muted" role="status">
        {{ missing }}
      </p>
      <UButton type="submit" size="xl" block icon="i-lucide-signature" :disabled="missing !== null" :loading="busy === 'sign'">
        {{ ordersNothing(s.kind) ? 'Verbindlich vereinbaren' : 'Verbindlich beauftragen' }}
      </UButton>
    </div>
  </form>
</template>
