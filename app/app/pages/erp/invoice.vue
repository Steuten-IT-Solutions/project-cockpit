<script setup lang="ts">
import { day, euro, INVOICE_STATES, type LineForm, lineToForm, openAmount, percentText, quantity, REMINDER_LEVELS, UNITS } from '#shared/lib/erp'
import { periodText } from '#shared/lib/language'
import { conditionsFor, conditionsText, type PaymentConditions, skontoCents, skontoDate, skontoPercentText } from '#shared/lib/paymentTerms'
import type { CatalogItem, InvoiceDetail, PaymentTerm } from '#shared/types/erp'

// One invoice. A draft is edited here (customer, dates, positions) and finalized;
// a finalized invoice shows its files, can be sent, cancelled, marked as paid and
// reminded. /erp/invoice?id=new starts a new draft.
interface EditorData {
  customers: { id: number, name: string, email: string | null, projectId: number | null, contactName: string | null, paymentTermId: number | null }[]
  paymentTerms: PaymentTerm[]
  projects: { id: number, name: string }[]
  catalog: CatalogItem[]
  smallBusiness: boolean
  paymentDays: number
  hasSettings: boolean
  today: string
}
type Page = EditorData & { invoice?: InvoiceDetail }

const route = useRoute()
const { time } = useFormat()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
const { data, refresh, error } = await useFetch<Page>(() => (isNew.value ? '/api/erp/invoices/form' : `/api/erp/invoices/${encodeURIComponent(id.value)}`))
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Diese Rechnung gibt es nicht.', fatal: true })
}
const invoice = computed(() => data.value?.invoice ?? null)
useHead({ title: computed(() => `${invoice.value?.number ?? 'Rechnungsentwurf'} · Cockpit`) })

const { busy, run } = useAction()

// ---- Draft form ----
const NONE = 'none'
const form = reactive({ customerId: '', projectId: NONE, deliveryDate: '', paymentDays: '14', skontoPercent: '', skontoDays: '', note: '', lines: [] as LineForm[] })

// Payment period and Skonto: copied from the customer's payment term, changeable in the draft.
function customerConditions(customerId: string): PaymentConditions {
  const d = data.value
  const customer = d?.customers.find(c => String(c.id) === customerId)
  return conditionsFor(d?.paymentTerms ?? [], customer?.paymentTermId ?? null, d?.paymentDays ?? 14)
}
function applyConditions(c: PaymentConditions) {
  form.paymentDays = String(c.paymentDays)
  form.skontoPercent = skontoPercentText(c.skontoBp)
  form.skontoDays = c.skontoDays === null ? '' : String(c.skontoDays)
}
function fill() {
  const inv = invoice.value
  const d = data.value
  if (d === undefined || d === null) return
  form.customerId = inv ? String(inv.customerId) : String(route.query.customer ?? '')
  form.projectId = inv?.projectId != null ? String(inv.projectId) : NONE
  form.deliveryDate = inv?.deliveryDate ?? d.today
  applyConditions(inv ? { paymentDays: inv.paymentDays, skontoBp: inv.skontoBp, skontoDays: inv.skontoDays } : customerConditions(form.customerId))
  form.note = inv?.note ?? ''
  form.lines = inv ? inv.lines.map(lineToForm) : []
}
fill()
watch(() => data.value?.invoice?.id, () => {
  fill()
  auto.reset()
})

// The customer's contact person, printed below its name in the address.
const contactName = computed(() => data.value?.customers.find(c => String(c.id) === form.customerId)?.contactName ?? null)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
const projectItems = computed(() => [{ value: NONE, label: '– kein Projekt –' }, ...(data.value?.projects ?? []).map(p => ({ value: String(p.id), label: p.name }))])
// Choosing a customer suggests the project linked to it and takes its payment term (not when
// the form is only being filled with the saved draft's own customer).
watch(() => form.customerId, (value) => {
  const customer = data.value?.customers.find(c => String(c.id) === value)
  if (customer?.projectId != null && form.projectId === NONE) form.projectId = String(customer.projectId)
  if (value !== '' && value !== String(invoice.value?.customerId ?? '')) applyConditions(customerConditions(value))
})
// "Zahlungsbedingung übernehmen": fills the fields from any term.
const termPick = ref<number | undefined>(undefined)
const termItems = computed(() => (data.value?.paymentTerms ?? []).filter(t => !t.archived).map(t => ({ value: t.id, label: `${t.name} · ${conditionsText(t)}` })))
watch(termPick, (termId) => {
  const term = data.value?.paymentTerms.find(t => t.id === termId)
  if (term !== undefined) applyConditions(term)
  termPick.value = undefined
})
const formError = ref<string | null>(null)

function payload() {
  return {
    customerId: form.customerId, projectId: form.projectId === NONE ? '' : form.projectId, deliveryDate: form.deliveryDate,
    paymentDays: Number(form.paymentDays), skontoPercent: form.skontoPercent, skontoDays: form.skontoDays, note: form.note, lines: form.lines,
  }
}

// A saved draft saves itself shortly after each change (no button). A new one is created
// with "Entwurf anlegen" (or by Vorschau/Festschreiben), then it switches to its own address.
const auto = useAutoSave({
  values: () => payload(),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/invoices/${id.value}`, payload())
  },
  saved: refresh,
  enabled: () => !isNew.value && invoice.value?.status === 'draft',
})

/** Makes sure the draft is stored as shown; its id, or null if that failed (the reason is shown). */
async function save(): Promise<number | null> {
  if (!isNew.value) return await auto.flush() ? Number(id.value) : null
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/invoices', payload())
    useNotice().ok(result.message)
    await navigateTo(`/erp/invoice?id=${result.id}`, { replace: true })
    return result.id
  }
  catch (e) {
    formError.value = errorMessage(e)
    return null
  }
  finally {
    busy.value = null
  }
}

async function preview() {
  // Opened before the request so that the browser does not block the new tab.
  const tab = openTab()
  const saved = await save()
  if (saved === null) {
    tab?.close()
    return
  }
  await openFile(`/api/erp/invoices/${saved}/preview`, tab)
}

const confirmFinalize = ref(false)
async function finalize() {
  const saved = await save()
  if (saved === null) return
  const result = await run('finalize', () => cockpitPost<{ number: string, message: string }>(`/api/erp/invoices/${saved}/finalize`))
  confirmFinalize.value = false
  if (result !== null) await refresh()
}

async function removeDraft() {
  // Unsaved changes of a draft that is being deleted need not be saved any more.
  auto.reset()
  const result = await run('delete', () => cockpitSend<{ message: string }>('DELETE', `/api/erp/invoices/${id.value}`))
  if (result !== null) await navigateTo('/erp/invoices')
}

// ---- Finalized invoice ----
const sendTo = ref('')
watch(invoice, (inv) => { sendTo.value = inv?.customerEmail ?? '' }, { immediate: true })
async function send() {
  if (await run('send', () => cockpitPost(`/api/erp/invoices/${id.value}/send`, { to: sendTo.value })) !== null) await refresh()
}

const confirmCancel = ref(false)
const cancelReason = ref('')
// Rechnungskorrektur: the invoice's positions as a starting point; the user removes what
// stays and lowers quantities or prices to the amount to credit.
const correcting = ref(false)
const correctionLines = ref<LineForm[]>([])
const correctionReason = ref('')
function startCorrection() {
  correctionLines.value = (invoice.value?.lines ?? []).map(lineToForm)
  correctionReason.value = ''
  correcting.value = true
}
async function correct() {
  const result = await run('correct', () => cockpitPost<{ id: number, message: string }>(`/api/erp/invoices/${id.value}/correct`,
    { lines: correctionLines.value, reason: correctionReason.value }))
  if (result !== null) {
    correcting.value = false
    await navigateTo(`/erp/invoice?id=${result.id}`)
  }
}
// Takes back a correction or cancellation the customer never got.
const confirmRetract = ref(false)
const retractReason = ref('')
async function retract() {
  if (await run('retract', () => cockpitPost(`/api/erp/invoices/${id.value}/retract`, { reason: retractReason.value })) !== null) {
    confirmRetract.value = false
    await refresh()
  }
}
const title = computed(() => invoice.value?.type !== '381' ? 'Rechnung' : invoice.value.correction ? 'Rechnungskorrektur' : 'Stornorechnung')
const open = computed(() => (invoice.value === null ? 0 : openAmount(invoice.value)))

async function cancel() {
  const result = await run('cancel', () => cockpitPost<{ id: number, message: string }>(`/api/erp/invoices/${id.value}/cancel`, { reason: cancelReason.value }))
  confirmCancel.value = false
  if (result !== null) await navigateTo(`/erp/invoice?id=${result.id}`)
}

const payment = reactive({ paidOn: '', amount: '', skonto: '', note: '' })
const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
// The Skonto the invoice offers: amount, last day, and whether it can still be deducted
// (nothing paid or deducted yet; a late payment with Skonto is the user's call, so allowed).
const skonto = computed(() => {
  const inv = invoice.value
  if (inv === null || inv.type !== '380' || inv.skontoBp === null || inv.issueDate === null) return null
  return { cents: skontoCents(inv.grossCents, inv.skontoBp), until: skontoDate(inv.issueDate, inv)!, percent: `${percentText(inv.skontoBp)}\u00A0%` }
})
watch(invoice, (inv) => {
  payment.paidOn = data.value?.today ?? ''
  payment.amount = inv ? centsText(openAmount(inv)) : ''
  payment.skonto = ''
}, { immediate: true })
function withSkonto() {
  if (skonto.value === null || invoice.value === null) return
  const deduct = Math.min(skonto.value.cents, openAmount(invoice.value))
  payment.skonto = centsText(deduct)
  payment.amount = centsText(openAmount(invoice.value) - deduct)
}
async function addPayment() {
  if (await run('payment', () => cockpitPost(`/api/erp/invoices/${id.value}/payments`, { ...payment })) !== null) {
    payment.note = ''
    await refresh()
  }
}
async function deletePayment(paymentId: number) {
  if (await run(`payment-${paymentId}`, () => cockpitSend('DELETE', `/api/erp/invoices/${id.value}/payments/${paymentId}`)) !== null) await refresh()
}

const reminder = ref<{ title: string, text: string, to: string | null, newDueDate: string } | null>(null)
const reminderTo = ref('')
async function prepareReminder() {
  const result = await run('reminder', () => $fetch<{ title: string, text: string, to: string | null, newDueDate: string }>(`/api/erp/invoices/${id.value}/reminder`))
  reminder.value = result
  reminderTo.value = result?.to ?? ''
}
async function sendReminder() {
  if (await run('remind', () => cockpitPost(`/api/erp/invoices/${id.value}/remind`, { to: reminderTo.value })) !== null) {
    reminder.value = null
    await refresh()
  }
}

const EVENTS: Record<string, string> = {
  'created': 'Angelegt', 'finalized': 'Festgeschrieben', 'sent': 'Gesendet an', 'payment': 'Zahlung', 'payment-deleted': 'Zahlung gelöscht', 'payment-date': 'Zahlungsdatum angepasst',
  'reminded': 'Gemahnt', 'cancelled': 'Storniert', 'corrected': 'Rechnungskorrektur', 'retracted': 'Zurückgezogen', 'credit-retracted': 'Zurückgezogen:', 'vat-check': 'USt-IdNr. beim BZSt geprüft',
}
const state = computed(() => INVOICE_STATES[invoice.value?.state ?? 'draft']!)
// Files open in a new tab, or as a download in the installed app (see useOpenFile).
const { open: openFile, openTab, busy: fileBusy } = useOpenFile()
</script>

<template>
  <div v-if="data" class="space-y-4">
    <NuxtLink to="/erp/invoices" class="text-sm text-muted hover:underline">
      ← Alle Rechnungen
    </NuxtLink>

    <!-- Draft: edit -->
    <template v-if="invoice === null || invoice.status === 'draft'">
      <PageTitle>
        {{ isNew ? 'Neue Rechnung' : 'Rechnungsentwurf' }}
      </PageTitle>
      <UAlert v-if="!data.hasSettings" color="warning" variant="subtle" title="Bitte trage zuerst deine Firmendaten ein." class="max-w-xl">
        <template #description>
          <NuxtLink to="/erp/settings" class="underline">
            Zu den Einstellungen
          </NuxtLink>
        </template>
      </UAlert>
      <UAlert v-if="data.customers.length === 0" color="warning" variant="subtle" title="Noch keine Kunden angelegt." class="max-w-xl">
        <template #description>
          <NuxtLink to="/erp/customers" class="underline">
            Kunden anlegen
          </NuxtLink>
        </template>
      </UAlert>
      <UAlert
v-if="invoice && invoice.timeEntryIds.length > 0" color="info" variant="subtle" class="max-w-xl"
        :title="`Dieser Entwurf rechnet ${invoice.timeEntryIds.length} erfasste Zeit(en) ab. Löschst du ihn, sind sie wieder offen.`" />
      <UCard>
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" class="mb-4" role="alert" />
        <form class="space-y-4" @submit.prevent="save()">
          <div class="grid gap-3 md:grid-cols-2">
            <UFormField label="Kunde" required :help="form.customerId === '' ? undefined : contactName ? `Ansprechpartner: ${contactName}` : 'Kein Ansprechpartner hinterlegt (beim Kunden eintragen).'">
              <USelect v-model="form.customerId" :items="customerItems" placeholder="Kunde wählen" class="w-full" />
            </UFormField>
            <UFormField label="Projekt" hint="optional">
              <USelect v-model="form.projectId" :items="projectItems" class="w-full" />
            </UFormField>
            <UFormField label="Leistungsdatum" required help="Tag der Lieferung oder Leistung. Haben alle Positionen einen Leistungszeitraum, steht stattdessen der Zeitraum bei den Positionen.">
              <UInput v-model="form.deliveryDate" type="date" class="w-full" />
            </UFormField>
            <UFormField label="Zahlungsziel (Tage)" help="Fällig ab dem Rechnungsdatum, also dem Tag des Festschreibens.">
              <UInput v-model="form.paymentDays" type="number" min="0" max="120" class="w-full" />
            </UFormField>
            <UFormField label="Skonto (%)" hint="optional" help="Kommt aus der Zahlungsbedingung des Kunden; leer = kein Skonto.">
              <UInput v-model="form.skontoPercent" inputmode="decimal" placeholder="z. B. 2" class="w-full" />
            </UFormField>
            <UFormField label="Skontofrist (Tage)" help="Ab dem Rechnungsdatum, höchstens das Zahlungsziel.">
              <UInput v-model="form.skontoDays" type="number" min="0" max="120" :disabled="form.skontoPercent.trim() === ''" class="w-full" />
            </UFormField>
            <UFormField v-if="termItems.length > 0" label="Zahlungsbedingung übernehmen" hint="optional">
              <USelect v-model="termPick" :items="termItems" placeholder="Zahlungsbedingung wählen …" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Hinweis auf der Rechnung" hint="optional">
            <UTextarea v-model="form.note" :maxlength="2000" :rows="2" autoresize placeholder="z. B. Leistungszeitraum 01.11.–30.11.2026" class="w-full" />
          </UFormField>
          <h2 class="font-semibold text-highlighted">
            Positionen
          </h2>
          <ErpLines v-model="form.lines" :catalog="data.catalog" :small-business="data.smallBusiness" :customer-id="form.customerId" :customers="data.customers" :day="form.deliveryDate" periods />
          <div class="flex flex-wrap gap-2 border-t border-default pt-4">
            <AutoSaveStatus v-if="!isNew" :auto="auto" class="w-full" />
            <UButton v-if="isNew" type="submit" :loading="busy === 'save'">
              Entwurf anlegen
            </UButton>
            <UButton color="neutral" variant="outline" icon="i-lucide-eye" @click="preview">
              Vorschau (PDF)
            </UButton>
            <UButton color="primary" variant="outline" icon="i-lucide-lock" @click="confirmFinalize = true">
              Festschreiben …
            </UButton>
            <UButton v-if="!isNew" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === 'delete'" @click="removeDraft">
              Entwurf löschen
            </UButton>
          </div>
          <UAlert v-if="confirmFinalize" color="warning" variant="subtle" title="Rechnung festschreiben?" role="alertdialog">
            <template #description>
              <p>Die Rechnung bekommt die nächste Nummer und das heutige Datum ({{ day(data.today) }}). Danach lässt sie sich nicht mehr ändern oder löschen, nur noch stornieren.</p>
              <div class="mt-3 flex gap-2">
                <UButton size="sm" :loading="busy === 'finalize'" @click="finalize">
                  Ja, festschreiben
                </UButton>
                <UButton size="sm" color="neutral" variant="ghost" @click="confirmFinalize = false">
                  Abbrechen
                </UButton>
              </div>
            </template>
          </UAlert>
        </form>
      </UCard>
    </template>

    <!-- Finalized: show, send, pay, remind, cancel -->
    <template v-else>
      <div class="flex flex-wrap items-center gap-3">
        <PageTitle>
          {{ title }} {{ invoice.number }}
        </PageTitle>
        <UBadge :color="state.tone" variant="subtle" :label="state.label" />
        <UBadge v-if="invoice.reminderLevel > 0" color="warning" variant="subtle" :label="REMINDER_LEVELS[invoice.reminderLevel]" />
      </div>
      <div class="grid gap-4 lg:grid-cols-3">
        <UCard class="lg:col-span-2">
          <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            <div>
              <dt class="text-muted">
                Kunde
              </dt>
              <dd>
                <NuxtLink :to="`/erp/customer?id=${invoice.customerId}`" class="text-primary hover:underline">{{ invoice.customerName }}</NuxtLink>
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                Rechnungsdatum
              </dt>
              <dd>{{ day(invoice.issueDate) }}</dd>
            </div>
            <div>
              <dt class="text-muted">
                Leistungsdatum
              </dt>
              <dd>{{ day(invoice.deliveryDate) }}</dd>
            </div>
            <div v-if="invoice.dueDate && invoice.type === '380'">
              <dt class="text-muted">
                Fällig am
              </dt>
              <dd>{{ day(invoice.dueDate) }}</dd>
            </div>
            <div v-if="skonto">
              <dt class="text-muted">
                Skonto
              </dt>
              <dd>{{ skonto.percent }} ({{ euro(skonto.cents) }}) bis {{ day(skonto.until) }}</dd>
            </div>
            <div v-if="invoice.precedingNumber">
              <dt class="text-muted">
                {{ invoice.correction ? 'Korrektur zu' : 'Storniert' }}
              </dt>
              <dd>
                <NuxtLink v-if="invoice.related[0]" :to="`/erp/invoice?id=${invoice.related[0].id}`" class="hover:underline">
                  {{ invoice.precedingNumber }}
                </NuxtLink>
                <span v-else>{{ invoice.precedingNumber }}</span>
              </dd>
            </div>
            <div v-for="r in invoice.type === '380' ? invoice.related.filter(r => r.correction) : []" :key="r.id">
              <dt class="text-muted">
                Rechnungskorrektur
              </dt>
              <dd>
                <NuxtLink :to="`/erp/invoice?id=${r.id}`" class="hover:underline">
                  {{ r.number }}
                </NuxtLink> · {{ euro(-r.grossCents) }}
              </dd>
            </div>
            <div v-if="invoice.cancelledBy">
              <dt class="text-muted">
                Storniert durch
              </dt>
              <dd>{{ invoice.cancelledBy }}</dd>
            </div>
          </dl>
          <ul class="mt-4 divide-y divide-default text-sm">
            <li v-for="(l, i) in invoice.lines" :key="i" class="flex justify-between gap-4 py-2">
              <div>
                <strong>{{ l.name }}</strong>
                <p v-if="periodText(invoice.language, l)" class="text-muted">
                  {{ periodText(invoice.language, l) }}
                </p>
                <p v-if="l.description" class="whitespace-pre-line text-muted">
                  {{ l.description }}
                </p>
                <p class="text-xs text-muted">
                  {{ quantity(l.quantityMilli) }} {{ UNITS[l.unit] }} × {{ euro(l.unitPriceCents) }}<span v-if="!data.smallBusiness"> · {{ l.vatRate }} %</span><span v-if="l.discountBp > 0"> · {{ percentText(l.discountBp) }} % Rabatt<template v-if="l.discountReason"> ({{ l.discountReason }})</template></span>
                </p>
              </div>
            </li>
          </ul>
          <dl class="ml-auto mt-2 max-w-xs space-y-1 text-sm">
            <div class="flex justify-between">
              <dt class="text-muted">
                Netto
              </dt><dd>{{ euro(invoice.netCents) }}</dd>
            </div>
            <div v-if="invoice.taxCents > 0" class="flex justify-between">
              <dt class="text-muted">
                USt.
              </dt><dd>{{ euro(invoice.taxCents) }}</dd>
            </div>
            <div class="flex justify-between font-semibold text-highlighted">
              <dt>Gesamt</dt><dd>{{ euro(invoice.grossCents) }}</dd>
            </div>
          </dl>
          <p v-if="invoice.note" class="mt-2 whitespace-pre-line text-sm text-muted">
            {{ invoice.note }}
          </p>
        </UCard>

        <div class="space-y-4">
          <UCard>
            <template #header>
              <h2 class="font-semibold text-highlighted">
                Dateien
              </h2>
            </template>
            <div class="flex flex-wrap gap-2">
              <UButton :loading="fileBusy" color="neutral" variant="outline" icon="i-lucide-file-text" @click="openFile(`/api/erp/invoices/${invoice.id}/pdf`)">
                PDF ansehen
              </UButton>
              <UButton :to="`/api/erp/invoices/${invoice.id}/xml`" external color="neutral" variant="outline" icon="i-lucide-file-code">
                XML
              </UButton>
            </div>
            <p class="mt-2 text-xs text-muted">
              ZUGFeRD-PDF mit eingebetteter E-Rechnung (XML). Festgeschrieben, Prüfsumme {{ invoice.hash?.slice(0, 12) }}…
            </p>
          </UCard>
          <UCard v-if="!invoice.retracted">
            <template #header>
              <h2 class="font-semibold text-highlighted">
                Per E-Mail senden
              </h2>
            </template>
            <form class="space-y-2" @submit.prevent="send">
              <UInput v-model="sendTo" type="email" placeholder="kunde@example.org" class="w-full" aria-label="Empfänger" />
              <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'">
                Senden
              </UButton>
            </form>
            <p v-if="invoice.sentAt" class="mt-2 text-xs text-muted">
              Zuletzt gesendet {{ time(invoice.sentAt) }}
            </p>
          </UCard>
        </div>
      </div>

      <div v-if="invoice.type === '380' && invoice.state !== 'cancelled'" class="grid gap-4 lg:grid-cols-2">
        <UCard>
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Zahlungen
            </h2>
          </template>
          <p class="text-sm">
            Bezahlt {{ euro(invoice.paidCents) }} von {{ euro(invoice.grossCents) }}<span v-if="invoice.skontoPaidCents > 0">, Skonto abgezogen {{ euro(invoice.skontoPaidCents) }}</span><span v-if="invoice.creditedCents > 0">, gutgeschrieben {{ euro(invoice.creditedCents) }}</span><span v-if="open > 0">, offen <strong>{{ euro(open) }}</strong></span>.
            <span v-if="invoice.paidCents + invoice.skontoPaidCents + invoice.creditedCents > invoice.grossCents" class="text-warning">
              Der Kunde hat {{ euro(invoice.paidCents + invoice.skontoPaidCents + invoice.creditedCents - invoice.grossCents) }} zu viel bezahlt; bitte erstatte den Betrag.
            </span>
          </p>
          <ul v-if="invoice.payments.length > 0" class="mt-2 divide-y divide-default text-sm">
            <li v-for="p in invoice.payments" :key="p.id" class="flex items-center justify-between gap-2 py-1">
              <span>{{ day(p.paidOn) }} · {{ euro(p.amountCents) }}<span v-if="p.skontoCents > 0"> + {{ euro(p.skontoCents) }} Skonto<template v-if="p.skontoTaxCents > 0"> (davon {{ euro(p.skontoTaxCents) }} USt)</template></span><span v-if="p.note" class="text-muted"> · {{ p.note }}</span></span>
              <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Zahlung vom ${day(p.paidOn)} löschen`" :loading="busy === `payment-${p.id}`" @click="deletePayment(p.id)" />
            </li>
          </ul>
          <form v-if="open > 0" class="mt-3 grid grid-cols-2 gap-2" @submit.prevent="addPayment">
            <UFormField label="Eingang am">
              <UInput v-model="payment.paidOn" type="date" class="w-full" />
            </UFormField>
            <UFormField label="Betrag (€)">
              <UInput v-model="payment.amount" inputmode="decimal" class="w-full" />
            </UFormField>
            <template v-if="skonto && invoice.skontoPaidCents === 0">
              <UFormField label="Skonto abgezogen (€)" hint="optional">
                <UInput v-model="payment.skonto" inputmode="decimal" placeholder="0,00" class="w-full" />
              </UFormField>
              <div class="flex items-end">
                <UButton color="neutral" variant="outline" @click="withSkonto()">
                  Mit Skonto bezahlt
                </UButton>
              </div>
            </template>
            <UFormField label="Notiz" hint="optional" class="col-span-2">
              <UInput v-model="payment.note" :maxlength="255" class="w-full" />
            </UFormField>
            <UButton type="submit" :loading="busy === 'payment'" class="col-span-2 justify-self-start">
              Zahlung erfassen
            </UButton>
          </form>
        </UCard>
        <UCard>
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Mahnwesen
            </h2>
          </template>
          <ul v-if="invoice.reminders.length > 0" class="mb-3 divide-y divide-default text-sm">
            <li v-for="r in invoice.reminders" :key="r.id" class="py-1">
              {{ REMINDER_LEVELS[r.level] }} am {{ day(r.sentOn) }} an {{ r.recipient }}, Frist {{ day(r.newDueDate) }}
            </li>
          </ul>
          <p v-if="invoice.state !== 'overdue'" class="text-sm text-muted">
            {{ invoice.state === 'paid' ? 'Bezahlt, keine Mahnung nötig.' : 'Erst nach dem Fälligkeitsdatum möglich.' }}
          </p>
          <template v-else>
            <UButton v-if="reminder === null" color="warning" variant="outline" icon="i-lucide-bell" :loading="busy === 'reminder'" @click="prepareReminder">
              {{ REMINDER_LEVELS[invoice.reminderLevel + 1] ?? 'Mahnung' }} vorbereiten
            </UButton>
            <form v-else class="space-y-2" @submit.prevent="sendReminder">
              <p class="text-sm font-medium">
                {{ reminder.title }}, neue Frist {{ day(reminder.newDueDate) }}
              </p>
              <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-elevated p-2 text-xs">{{ reminder.text }}</pre>
              <UInput v-model="reminderTo" type="email" class="w-full" aria-label="Empfänger der Mahnung" />
              <div class="flex gap-2">
                <UButton type="submit" color="warning" icon="i-lucide-send" :loading="busy === 'remind'">
                  Senden
                </UButton>
                <UButton color="neutral" variant="ghost" @click="reminder = null">
                  Abbrechen
                </UButton>
              </div>
            </form>
          </template>
        </UCard>
      </div>

      <UCard v-if="invoice.type === '381' && !invoice.retracted && invoice.sentAt === null">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Zurückziehen
          </h2>
        </template>
        <p class="text-sm text-muted">
          Nur möglich, solange der Kunde das Dokument nicht bekommen hat, auch nicht auf anderem Weg als über das ERP. Es bleibt mit seiner Nummer gespeichert, zählt aber nicht mehr. Danach kannst du in der Rechnung {{ invoice.precedingNumber }} neu korrigieren oder stornieren.
        </p>
        <UButton v-if="!confirmRetract" class="mt-3" color="error" variant="outline" icon="i-lucide-undo-2" @click="confirmRetract = true">
          Zurückziehen …
        </UButton>
        <form v-else class="mt-3 space-y-2" @submit.prevent="retract">
          <UFormField label="Grund" hint="optional, nur für deine Unterlagen">
            <UInput v-model="retractReason" :maxlength="300" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" color="error" :loading="busy === 'retract'">
              Der Kunde hat es nicht, zurückziehen
            </UButton>
            <UButton color="neutral" variant="ghost" @click="confirmRetract = false">
              Abbrechen
            </UButton>
          </div>
        </form>
      </UCard>

      <UCard v-if="invoice.type === '380' && invoice.cancelledBy === null && invoice.creditedCents < invoice.grossCents">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Rechnungskorrektur
          </h2>
        </template>
        <p class="text-sm text-muted">
          Schreibt einen Teil der Rechnung gut, z. B. eine Position, die nicht geleistet wurde, oder einen nachträglichen Preisnachlass. Entferne die Positionen, die bleiben, und setze Menge oder Preis auf das, was gutgeschrieben wird. Die Rechnung bleibt gültig, ihr offener Betrag sinkt.
        </p>
        <UButton v-if="!correcting" class="mt-3" color="neutral" variant="outline" icon="i-lucide-undo-2" @click="startCorrection">
          Rechnungskorrektur …
        </UButton>
        <form v-else class="mt-3 space-y-3" @submit.prevent="correct">
          <ErpLines v-model="correctionLines" :catalog="[]" :small-business="data.smallBusiness" periods />
          <UFormField label="Grund" hint="optional, steht auf der Rechnungskorrektur">
            <UInput v-model="correctionReason" :maxlength="300" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :loading="busy === 'correct'">
              Rechnungskorrektur erstellen
            </UButton>
            <UButton color="neutral" variant="ghost" @click="correcting = false">
              Abbrechen
            </UButton>
          </div>
        </form>
      </UCard>

      <UCard v-if="invoice.type === '380' && invoice.cancelledBy === null && invoice.creditedCents === 0">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Stornieren
          </h2>
        </template>
        <p class="text-sm text-muted">
          Eine festgeschriebene Rechnung wird nicht geändert, sondern durch eine Stornorechnung über alle Positionen aufgehoben. Danach kannst du eine neue Rechnung schreiben.
        </p>
        <UButton v-if="!confirmCancel" class="mt-3" color="error" variant="outline" @click="confirmCancel = true">
          Stornieren …
        </UButton>
        <form v-else class="mt-3 space-y-2" @submit.prevent="cancel">
          <UFormField label="Grund" hint="optional, steht auf der Stornorechnung">
            <UInput v-model="cancelReason" :maxlength="300" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" color="error" :loading="busy === 'cancel'">
              Stornorechnung erstellen
            </UButton>
            <UButton color="neutral" variant="ghost" @click="confirmCancel = false">
              Abbrechen
            </UButton>
          </div>
        </form>
      </UCard>

      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Verlauf
          </h2>
        </template>
        <ul class="space-y-1 text-sm">
          <li v-for="(e, i) in invoice.events" :key="i">
            <span class="text-muted">{{ time(e.createdAt) }}</span> · {{ EVENTS[e.event] ?? e.event }}<span v-if="e.detail && e.event !== 'payment'">{{ `: ${e.detail}` }}</span>
          </li>
        </ul>
      </UCard>
    </template>
  </div>
</template>
