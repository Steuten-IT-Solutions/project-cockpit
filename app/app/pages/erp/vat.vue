<script setup lang="ts">
import QRCode from 'qrcode'
import { day, euro } from '#shared/lib/erp'
import type { ElsterState } from '#shared/lib/elster'
import { periodLabel, rateExpectedOn, rateNotDueYet, VAT_CASE_LABELS, VAT_CASES, VAT_PAYMENT_ACCOUNTS, epcQrText, vatTransferFields, vatTransferReference, type VatCase, type VatFields, type VatInvoice, type VatPayment, type VatPaymentAccount, type VatPaymentStatus, type VatSuggestion } from '#shared/lib/vat'

// The VAT return (Umsatzsteuer-Voranmeldung). As a small business the company only owes the
// VAT on services from companies abroad (§ 13b UStG); this page shows for which months a return
// is due, sends it over ELSTER or records that it was typed into Mein ELSTER. The computing is
// in shared/lib/vat.ts, the sending in server/lib/erp/elster.ts.
useHead({ title: 'Umsatzsteuer · Cockpit' })

interface Line { invoice: VatInvoice, vatCase: VatCase, suggested: VatSuggestion, baseCents: number | null }
interface Filed { id: number, period: string, fields: VatFields, corrected: boolean, method: string, filedOn: string, note: string | null }
interface Month { period: string, dueDate: string, lines: Line[], missingRates: string[], fields: VatFields, filed: Filed[], changedSinceFiling: boolean, payments: VatPayment[], payment: VatPaymentStatus }
interface Answer {
  vat: {
    year: number
    months: Month[]
    review: { invoice: VatInvoice, suggestion: VatSuggestion }[]
    foreign: { invoice: VatInvoice, suggestion: VatSuggestion }[]
    rates: { currency: string, period: string, rate: number | null, source: 'ecb' | 'manual' | null }[]
  }
  currentYear: number
  today: string
  smallBusiness: boolean
  taxNumber: string | null
}

const year = ref<number | null>(null)
const { data, refresh } = await useFetch<Answer>('/api/erp/vat', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
// Sending over ELSTER: settings and transmissions (components VatElsterSettings, VatElsterMonth).
const { data: elster, refresh: refreshElster } = await useFetch<ElsterState>('/api/erp/vat/elster', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
async function afterSend() {
  await Promise.all([refresh(), refreshElster()])
}
const { busy, run } = useAction()
const yearItems = computed(() => {
  const current = data.value?.currentYear ?? new Date().getFullYear()
  return Array.from({ length: 4 }, (_, i) => current - i)
})
const selectedYear = computed({
  get: () => data.value?.vat.year ?? data.value?.currentYear ?? new Date().getFullYear(),
  set: (v: number) => { year.value = v },
})

// Months and the cards below start folded: only the title and the badges show; a click on the
// header opens one. Keys: the month ("2026-08"), "rates" and "cases".
const opened = ref<string[]>([])
// A rate of a month that is still running (or ended less than five days ago) cannot be out yet:
// that is no task, only a note when it comes (rateExpectedOn). Sending stays blocked until it is there.
const notDue = (period: string) => data.value !== undefined && data.value !== null && rateNotDueYet(period, data.value.today)
const missingRateCount = computed(() => data.value?.vat.rates.filter(r => r.rate === null && !notDue(r.period)).length ?? 0)
const pendingRateCount = computed(() => data.value?.vat.rates.filter(r => r.rate === null && notDue(r.period)).length ?? 0)
const isOpen = (period: string) => opened.value.includes(period)
function toggle(period: string) {
  opened.value = isOpen(period) ? opened.value.filter(p => p !== period) : [...opened.value, period]
}

/** Whole euros as the form asks for them ("volle EUR"), e.g. "76 €". */
const wholeEuro = (value: number) => `${value.toLocaleString('de-DE')}\u00a0€`

/** The Kennzahlen of a month as rows; only the ones with a value, Kz 83 always. */
function fieldRows(f: VatFields) {
  const all = [
    { kz: '46', label: 'Sonstige Leistungen von Unternehmern aus der EU (§ 13b Abs. 1), Bemessungsgrundlage', value: wholeEuro(f.kz46), show: f.kz46 !== 0 || f.kz47 !== 0 },
    { kz: '47', label: 'Steuer dazu (19 %)', value: euro(f.kz47), show: f.kz46 !== 0 || f.kz47 !== 0 },
    { kz: '84', label: 'Andere Leistungen (§ 13b Abs. 2), z. B. von Unternehmern außerhalb der EU, Bemessungsgrundlage', value: wholeEuro(f.kz84), show: f.kz84 !== 0 || f.kz85 !== 0 },
    { kz: '85', label: 'Steuer dazu (19 %)', value: euro(f.kz85), show: f.kz84 !== 0 || f.kz85 !== 0 },
    { kz: '83', label: 'Verbleibende Umsatzsteuer-Vorauszahlung', value: euro(f.kz83), show: true },
  ]
  return all.filter(r => r.show)
}

type MonthState = { label: string, color: 'success' | 'warning' | 'error' | 'neutral' }
function state(m: Month): MonthState {
  const latest = m.filed.at(-1)
  if (latest !== undefined && m.changedSinceFiling) return { label: 'geändert seit Abgabe: berichtigen', color: 'error' }
  if (latest !== undefined) return { label: `abgegeben am ${day(latest.filedOn)}`, color: 'success' }
  if (data.value && m.period >= data.value.today.slice(0, 7)) return { label: 'Monat läuft noch', color: 'neutral' }
  if (data.value && data.value.today > m.dueDate) return { label: `überfällig seit ${day(m.dueDate)}`, color: 'error' }
  return { label: `fällig am ${day(m.dueDate)}`, color: 'warning' }
}

// "Als abgegeben vermerken": date per month, today by default.
const filedOn = reactive<Record<string, string>>({})
const filedDate = (period: string) => filedOn[period] ?? data.value?.today ?? ''
async function markFiled(m: Month) {
  const ok = await run(`filed-${m.period}`, () => cockpitPost('/api/erp/vat/returns', { period: m.period, filedOn: filedDate(m.period) }))
  if (ok !== null) await refresh()
}

// Payments: the ERP does not pay, it only notes the transfers to the tax office, so the page
// shows which months are still open. Shown once the month is over and something is owed.
const showPayment = (m: Month) => data.value !== null && data.value !== undefined && m.period < data.value.today.slice(0, 7) && (m.payment.dueCents > 0 || m.payments.length > 0)
function paymentState(m: Month): MonthState {
  const p = m.payment
  if (p.openCents === 0) return { label: 'bezahlt', color: 'success' }
  if (p.openCents < 0) return { label: `${euro(-p.openCents)} zu viel gezahlt`, color: 'warning' }
  const late = data.value !== null && data.value !== undefined && data.value.today > m.dueDate
  return { label: p.paidCents > 0 ? `${euro(p.openCents)} offen` : `nicht bezahlt: ${euro(p.openCents)}`, color: late ? 'error' : 'warning' }
}
interface PaymentForm { paidOn: string, amount: string, paidFrom: VatPaymentAccount }
const paymentForms = ref<Record<string, PaymentForm>>({})
const newPaymentForm = (m: Month): PaymentForm => {
  const open = Math.max(m.payment.openCents, 0)
  return { paidOn: data.value?.today ?? '', amount: open === 0 ? '' : (open / 100).toFixed(2).replace('.', ','), paidFrom: 'business' }
}
// One form per month, prefilled with today and the open amount; filled outside the template so
// rendering does not change state.
watch(data, (d) => {
  for (const m of d?.vat.months ?? []) {
    if (paymentForms.value[m.period] === undefined) paymentForms.value[m.period] = newPaymentForm(m)
  }
}, { immediate: true })
const paymentForm = (m: Month): PaymentForm => paymentForms.value[m.period] ?? newPaymentForm(m)
const accountItems = Object.entries(VAT_PAYMENT_ACCOUNTS).map(([value, label]) => ({ value, label }))
async function addPayment(m: Month) {
  const ok = await run(`pay-${m.period}`, () => cockpitPost('/api/erp/vat/payments', { period: m.period, ...paymentForm(m) }))
  if (ok !== null) {
    // The next form starts again from what is still open.
    paymentForms.value = Object.fromEntries(Object.entries(paymentForms.value).filter(([k]) => k !== m.period))
    await refresh()
    // refresh() replaces data, so the watcher above prefills the form again with the new open amount.
  }
}
// Transfer details to paste into the banking app: the tax office's account comes from ERiC
// (chosen office on this page), the tax number from the company data.
const toast = useToast()
const transferFields = (m: Month) => {
  const bank = elster.value?.bank ?? null
  const taxNumber = data.value?.taxNumber ?? null
  if (bank === null || taxNumber === null || m.payment.openCents <= 0) return null
  return vatTransferFields(bank, m.payment.openCents, vatTransferReference(taxNumber, m.period))
}
// GiroCode (EPC QR code) per month, made in the browser on request: scanned with the banking
// app on the phone, it fills all fields of the transfer at once.
const qrCodes = ref<Record<string, string>>({})
async function showQr(m: Month) {
  const bank = elster.value?.bank ?? null
  const taxNumber = data.value?.taxNumber ?? null
  if (bank === null || taxNumber === null || m.payment.openCents <= 0) return
  const text = epcQrText(bank, m.payment.openCents, vatTransferReference(taxNumber, m.period))
  qrCodes.value = { ...qrCodes.value, [m.period]: await QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 240 }) }
}

async function copyField(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.add({ title: `${label} kopiert`, color: 'success', icon: 'i-lucide-check' })
  }
  catch {
    toast.add({ title: 'Kopieren hat nicht geklappt', description: 'Bitte von Hand abschreiben.', color: 'error' })
  }
}

// Transfer confirmations (PDF or photo): uploading one for a month notes the payment from it;
// for a payment noted by hand it is attached afterwards. The server reads amount and day.
const csrf = computed(() => useCockpitSession().value?.csrf ?? '')
const { open: openFile } = useOpenFile()
async function uploadReceipt(event: Event, target: { period: string } | { paymentId: number }) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file === undefined) return
  const body = new FormData()
  body.append('file', file)
  if ('paymentId' in target) body.append('paymentId', String(target.paymentId))
  else {
    body.append('period', target.period)
    body.append('paidFrom', paymentForms.value[target.period]?.paidFrom ?? 'business')
  }
  const key = 'paymentId' in target ? `receipt-${target.paymentId}` : `receipt-${target.period}`
  const ok = await run(key, () => $fetch<{ message: string }>('/api/erp/vat/payments/receipt', { method: 'POST', body, headers: { 'X-CSRF-Token': csrf.value } }))
  input.value = ''
  if (ok !== null) {
    if ('period' in target) paymentForms.value = Object.fromEntries(Object.entries(paymentForms.value).filter(([k]) => k !== target.period))
    await refresh()
  }
}

// Removing asks once more: the first click only arms the button.
const armed = ref<number | null>(null)
async function removePayment(p: VatPayment) {
  if (armed.value !== p.id) {
    armed.value = p.id
    return
  }
  const ok = await run(`unpay-${p.id}`, () => cockpitSend('DELETE', `/api/erp/vat/payments/${p.id}`))
  armed.value = null
  if (ok !== null) await refresh()
}

// The case of a foreign invoice: "auto" stands for the ERP's suggestion (stored as NULL).
const caseItems = (s: VatSuggestion) => [
  { value: 'auto', label: `Vorschlag: ${VAT_CASE_LABELS[s.vatCase]}` },
  ...VAT_CASES.map(c => ({ value: c, label: VAT_CASE_LABELS[c] })),
]
async function setCase(invoice: VatInvoice, value: string) {
  const ok = await run(`case-${invoice.id}`, () => cockpitSend('PUT', `/api/erp/vat/invoices/${invoice.id}`, { vatCase: value === 'auto' ? null : value }))
  if (ok !== null) await refresh()
}

// Rates typed in by hand (only needed if the ECB's could not be fetched or differs from the BMF list).
const rateText = ref<Record<string, string>>({})
const rateKeyOf = (r: { currency: string, period: string }) => `${r.currency} ${r.period}`
const rateValue = (r: { currency: string, period: string, rate: number | null }) => rateText.value[rateKeyOf(r)] ?? (r.rate === null ? '' : String(r.rate).replace('.', ','))
async function saveRate(r: { currency: string, period: string, rate: number | null }) {
  const ok = await run(`rate-${rateKeyOf(r)}`, () => cockpitSend('PUT', '/api/erp/vat/rates', { currency: r.currency, period: r.period, rate: rateValue(r) }))
  if (ok !== null) {
    rateText.value = Object.fromEntries(Object.entries(rateText.value).filter(([k]) => k !== rateKeyOf(r)))
    await refresh()
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Umsatzsteuer {{ data.vat.year }}
      </PageTitle>
      <USelect v-model="selectedYear" :items="yearItems" class="w-28" aria-label="Jahr" />
    </div>

    <p class="max-w-3xl text-sm text-muted">
      Als Kleinunternehmer stellst du keine Umsatzsteuer in Rechnung. Kaufst du aber Leistungen bei Firmen im Ausland ein, die ohne deutsche Umsatzsteuer abrechnen,
      schuldest du die Steuer selbst (§ 13b UStG). Für jeden Monat mit solchen Rechnungen musst du bis zum 10. des Folgemonats eine Umsatzsteuer-Voranmeldung abgeben
      und die Steuer zahlen; Monate ohne solche Rechnungen brauchen keine (§ 18 Abs. 4a UStG). Vorsteuer darfst du als Kleinunternehmer nicht abziehen.
    </p>

    <UAlert
      v-if="!data.smallBusiness" color="warning" variant="subtle" icon="i-lucide-triangle-alert"
      title="In den Einstellungen ist die Kleinunternehmerregelung aus. Diese Seite rechnet nur die Steuer nach § 13b; deine eigenen Umsätze und die Vorsteuer fehlen noch." />
    <UAlert
      v-if="data.taxNumber === null" color="neutral" variant="subtle" icon="i-lucide-info"
      title="In den Firmendaten fehlt die Steuernummer. Für die Abgabe in Mein ELSTER brauchst du sie hier nicht, für den Versand aus dem ERP schon."
      :actions="[{ label: 'Zu den Einstellungen', to: '/erp/settings?tab=firma#firma-steuern', color: 'neutral', variant: 'outline' }]" />
    <UAlert
      v-if="data.vat.review.length > 0" color="warning" variant="subtle" icon="i-lucide-list-checks"
      :title="`${data.vat.review.length === 1 ? 'Eine Auslandsrechnung' : `${data.vat.review.length} Auslandsrechnungen`}: bitte unten einmal den Steuerfall bestätigen.`" />

    <UCard v-if="data.vat.months.length === 0">
      <p class="text-sm text-muted">
        In {{ data.vat.year }} gibt es keine Rechnungen mit Steuer nach § 13b, also auch keine Voranmeldung.
      </p>
    </UCard>

    <UCard v-for="m in data.vat.months" :key="m.period">
      <template #header>
        <FoldHeader :title="periodLabel(m.period)" :open="isOpen(m.period)" @toggle="toggle(m.period)">
          <UBadge :color="state(m).color" variant="subtle" :label="state(m).label" />
          <UBadge v-if="showPayment(m)" :color="paymentState(m).color" variant="subtle" :label="paymentState(m).label" icon="i-lucide-banknote" />
        </FoldHeader>
      </template>
      <template v-if="isOpen(m.period)" #default>
      <div class="space-y-3">
        <UAlert
          v-if="m.missingRates.length > 0 && notDue(m.period)" color="neutral" variant="subtle" icon="i-lucide-clock"
          :title="`Der amtliche Kurs für ${m.missingRates.join(', ')} kommt ab ${day(rateExpectedOn(m.period))} automatisch. Bis dahin sind die Summen vorläufig.`" />
        <UAlert
          v-else-if="m.missingRates.length > 0" color="error" variant="subtle" icon="i-lucide-circle-alert"
          :title="`Der amtliche Kurs für ${m.missingRates.join(', ')} fehlt noch; die Summen sind unvollständig. Trag ihn unten unter „Amtliche Umrechnungskurse“ ein.`" />
        <table class="w-full text-sm">
          <tbody>
            <tr v-for="r in fieldRows(m.fields)" :key="r.kz" class="border-t border-default first:border-t-0">
              <td class="w-14 py-1 align-top font-mono text-muted">
                Kz {{ r.kz }}
              </td>
              <td class="py-1 pr-2">
                {{ r.label }}
              </td>
              <td class="py-1 text-right font-medium whitespace-nowrap text-highlighted">
                {{ r.value }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="text-xs text-muted">
          Bemessungsgrundlagen in vollen Euro (Cent fallen weg), Steuer auf den Cent genau. In Mein ELSTER: Formular „Umsatzsteuer-Voranmeldung {{ m.period.slice(0, 4) }}“, Zeitraum {{ periodLabel(m.period) }}.
          <template v-if="m.changedSinceFiling">
            Weil sich Werte geändert haben, gib eine berichtigte Voranmeldung ab (Kz 10 = 1) und vermerke sie danach hier.
          </template>
        </p>

        <details class="text-sm">
          <summary class="cursor-pointer text-muted">
            {{ m.lines.length === 1 ? '1 Rechnung' : `${m.lines.length} Rechnungen` }}
          </summary>
          <ul class="mt-2 divide-y divide-default">
            <li v-for="l in m.lines" :key="l.invoice.id" class="flex flex-wrap justify-between gap-2 py-1">
              <NuxtLink :to="`/erp/incoming-invoice?id=${l.invoice.id}`" class="hover:underline">
                {{ day(l.invoice.issueDate) }} · {{ l.invoice.supplierName }} · {{ l.invoice.number }}<template v-if="l.invoice.kind === 'credit'">
                  (Gutschrift)
                </template>
                <span v-if="l.invoice.description" class="block text-muted">{{ l.invoice.description }}</span>
              </NuxtLink>
              <span class="text-right">
                <template v-if="l.invoice.currency !== 'EUR' && l.invoice.originalNetCents !== null">
                  {{ (l.invoice.originalNetCents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 }) }} {{ l.invoice.currency }} →
                </template>
                {{ l.baseCents === null ? (notDue(m.period) ? 'Kurs folgt' : 'Kurs fehlt') : euro(l.baseCents) }}
                · Kz {{ l.vatCase === 'eu' ? '46' : '84' }}
              </span>
            </li>
          </ul>
        </details>

        <VatElsterMonth
          v-if="elster && m.period < data.today.slice(0, 7) && m.missingRates.length === 0 && (m.filed.length === 0 || m.changedSinceFiling)"
          :period="m.period" :state="elster" :corrected="m.filed.length > 0" @sent="afterSend" />
        <VatTransmissions v-else-if="elster" :period="m.period" :state="elster" />

        <div v-if="m.filed.length > 0" class="text-xs text-muted">
          <p v-for="f in m.filed" :key="f.id">
            {{ f.corrected ? 'Berichtigte Voranmeldung' : 'Voranmeldung' }} abgegeben am {{ day(f.filedOn) }} ({{ f.method === 'elster' ? 'aus dem ERP' : 'in Mein ELSTER' }}): Kz 83 {{ euro(f.fields.kz83) }}
          </p>
        </div>
        <div v-if="m.period < data.today.slice(0, 7) && (m.filed.length === 0 || m.changedSinceFiling)" class="flex flex-wrap items-end gap-2">
          <p class="basis-full text-xs text-muted">
            Oder in Mein ELSTER abgegeben? Dann hier vermerken:
          </p>
          <UFormField label="Abgegeben am">
            <UInput :model-value="filedDate(m.period)" type="date" :max="data.today" @update:model-value="(v: string) => { filedOn[m.period] = v }" />
          </UFormField>
          <UButton
            icon="i-lucide-check" :loading="busy === `filed-${m.period}`" :disabled="m.missingRates.length > 0"
            @click="markFiled(m)">
            {{ m.filed.length > 0 ? 'Berichtigung vermerken' : 'Als abgegeben vermerken' }}
          </UButton>
        </div>

        <div v-if="showPayment(m)" class="space-y-2 border-t border-default pt-3">
          <h3 class="text-sm font-medium text-highlighted">
            Zahlung ans Finanzamt
          </h3>
          <p class="text-xs text-muted">
            Die Steuer überweist du selbst (fällig am {{ day(m.dueDate) }}).
            {{ m.filed.length > 0 ? 'Zu zahlen ist der abgegebene Betrag' : 'Zu zahlen ist der Betrag, den du abgibst' }}: {{ euro(m.payment.dueCents) }}{{ m.payment.paidCents > 0 ? `, gezahlt ${euro(m.payment.paidCents)}` : '' }}.
          </p>
          <ul v-if="m.payments.length > 0" class="divide-y divide-default text-sm">
            <li v-for="p in m.payments" :key="p.id" class="flex flex-wrap items-center justify-between gap-2 py-1">
              <span>{{ day(p.paidOn) }} · {{ euro(p.amountCents) }} · {{ VAT_PAYMENT_ACCOUNTS[p.paidFrom] }}<template v-if="p.note">
                · {{ p.note }}
              </template></span>
              <span class="flex items-center gap-1">
              <UButton
                v-if="p.receiptName" size="xs" color="neutral" variant="ghost" icon="i-lucide-file-check" :aria-label="`Bestätigung ${p.receiptName} öffnen`"
                @click="openFile(`/api/erp/vat/payments/${p.id}/receipt`)">
                Beleg
              </UButton>
              <label v-else class="cursor-pointer rounded-md px-2 py-1 text-xs text-primary hover:bg-elevated">
                {{ busy === `receipt-${p.id}` ? 'Lädt …' : 'Beleg anhängen' }}
                <input type="file" accept="application/pdf,image/png,image/jpeg" class="sr-only" @change="(e: Event) => uploadReceipt(e, { paymentId: p.id })">
              </label>
              <UButton
                size="xs" :color="armed === p.id ? 'error' : 'neutral'" variant="ghost" icon="i-lucide-trash-2" :loading="busy === `unpay-${p.id}`"
                :aria-label="`Zahlung vom ${day(p.paidOn)} entfernen`" @click="removePayment(p)">
                {{ armed === p.id ? 'Wirklich entfernen?' : '' }}
              </UButton>
              </span>
            </li>
          </ul>
          <div v-if="m.payment.openCents > 0" class="space-y-1">
            <ul v-if="transferFields(m) !== null" class="divide-y divide-default rounded-md bg-elevated px-2 text-sm">
              <li v-for="f in transferFields(m)!" :key="f.label" class="flex items-center justify-between gap-2 py-1">
                <span class="min-w-0">
                  <span class="block text-xs text-muted">{{ f.label }}</span>
                  <span class="block break-all text-highlighted">{{ f.shown }}</span>
                </span>
                <UButton
                  color="neutral" variant="ghost" icon="i-lucide-copy" :aria-label="`${f.label} kopieren`"
                  @click="copyField(f.label, f.copied)" />
              </li>
            </ul>
            <template v-if="transferFields(m) !== null">
              <img v-if="qrCodes[m.period]" :src="qrCodes[m.period]" alt="GiroCode für die Überweisung" class="size-60 rounded-md bg-white">
              <UButton v-else color="neutral" variant="outline" icon="i-lucide-qr-code" @click="showQr(m)">
                GiroCode zeigen
              </UButton>
              <p v-if="qrCodes[m.period]" class="text-xs text-muted">
                Mit der Banking-App scannen (in vielen Apps unter „Überweisen“ → Kamera/QR-Code), dann Betrag und Verwendungszweck prüfen.
              </p>
            </template>
            <p v-else class="text-xs text-muted">
              Für die Überweisungsdaten unten unter „Versand über ELSTER“ dein Finanzamt wählen und in den Firmendaten die Steuernummer eintragen.
            </p>
          </div>
          <div v-if="m.payment.openCents > 0" class="space-y-1">
            <label class="inline-flex cursor-pointer items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-inverted hover:bg-primary/75">
              <UIcon name="i-lucide-upload" class="size-4" />
              {{ busy === `receipt-${m.period}` ? 'Wird gelesen …' : 'Überweisungsbestätigung hochladen' }}
              <input type="file" accept="application/pdf,image/png,image/jpeg" class="sr-only" @change="(e: Event) => uploadReceipt(e, { period: m.period })">
            </label>
            <p class="text-xs text-muted">
              PDF oder Screenshot aus der Banking-App: Das ERP liest Betrag und Datum daraus und vermerkt die Zahlung (Konto wie unten gewählt). Oder von Hand:
            </p>
          </div>
          <div v-if="m.payment.openCents > 0" class="flex flex-wrap items-end gap-2">
            <UFormField label="Bezahlt am">
              <UInput v-model="paymentForm(m).paidOn" type="date" :max="data.today" />
            </UFormField>
            <UFormField label="Betrag in €">
              <UInput v-model="paymentForm(m).amount" inputmode="decimal" class="w-28" placeholder="z. B. 3,28" />
            </UFormField>
            <UFormField label="Von">
              <USelect v-model="paymentForm(m).paidFrom" :items="accountItems" class="w-44" />
            </UFormField>
            <UButton icon="i-lucide-banknote" :loading="busy === `pay-${m.period}`" @click="addPayment(m)">
              Zahlung vermerken
            </UButton>
          </div>
        </div>
      </div>
      </template>
    </UCard>

    <VatElsterSettings v-if="elster" :state="elster" @changed="refreshElster" />

    <UCard v-if="data.vat.rates.length > 0">
      <template #header>
        <FoldHeader title="Amtliche Umrechnungskurse" :open="isOpen('rates')" @toggle="toggle('rates')">
          <UBadge v-if="missingRateCount > 0" color="error" variant="subtle" :label="`${missingRateCount} fehlt`" />
          <UBadge v-if="pendingRateCount > 0" color="neutral" variant="subtle" :label="`${pendingRateCount} folgt`" />
        </FoldHeader>
      </template>
      <template v-if="isOpen('rates')" #default>
      <p class="mb-3 text-sm text-muted">
        Rechnungen in fremder Währung werden mit dem Monatsdurchschnitt umgerechnet, den das Bundesfinanzministerium bekannt gibt (§ 16 Abs. 6 UStG), nicht mit dem Kurs deiner Bank.
        Das ERP holt ihn nach Monatsende bei der Europäischen Zentralbank: Die BMF-Kurse sind deren Monatsdurchschnitte, auf vier Stellen gerundet.
        Weicht ein Kurs von der BMF-Liste ab, trag den BMF-Wert hier ein (Einheiten der Währung je 1 Euro).
      </p>
      <ul class="divide-y divide-default text-sm">
        <li v-for="r in data.vat.rates" :key="rateKeyOf(r)" class="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{{ periodLabel(r.period) }} · 1 € = … {{ r.currency }}
            <span class="text-xs text-muted">({{ r.source === 'ecb' ? 'EZB-Monatsdurchschnitt' : r.source === 'manual' ? 'von Hand' : notDue(r.period) ? `kommt ab ${day(rateExpectedOn(r.period))}` : 'fehlt' }})</span>
          </span>
          <span class="flex gap-2">
            <UInput
              :model-value="rateValue(r)" inputmode="decimal" placeholder="z. B. 1,1064" class="w-32" :aria-label="`Kurs ${r.currency} ${periodLabel(r.period)}`"
              @update:model-value="(v: string) => { rateText[rateKeyOf(r)] = v }" />
            <UButton
              color="neutral" variant="outline" :loading="busy === `rate-${rateKeyOf(r)}`" :disabled="rateText[rateKeyOf(r)] === undefined"
              @click="saveRate(r)">
              Speichern
            </UButton>
          </span>
        </li>
      </ul>
      </template>
    </UCard>

    <UCard v-if="data.vat.foreign.length > 0">
      <template #header>
        <FoldHeader title="Steuerfall der Auslandsrechnungen" :open="isOpen('cases')" @toggle="toggle('cases')">
          <UBadge v-if="data.vat.review.length > 0" color="warning" variant="subtle" :label="`${data.vat.review.length} prüfen`" />
        </FoldHeader>
      </template>
      <template v-if="isOpen('cases')" #default>
      <p class="mb-3 text-sm text-muted">
        Das ERP schlägt den Fall nach dem Land des Lieferanten und der Umsatzsteuer auf der Rechnung vor. Fehlt beim Lieferanten das Land, steht die Rechnung hier mit „prüfen“. Ware aus dem Ausland zählt nicht (dafür gibt es die Einfuhrumsatzsteuer beim Zoll).
        Hat eine ausländische Firma dir deutsche Umsatzsteuer berechnet, kann § 13b trotzdem gelten: Dann schuldest du die Steuer selbst, und die Firma sollte die Rechnung ohne Steuer neu ausstellen. Im Zweifel frag dein Finanzamt.
      </p>
      <ul class="divide-y divide-default text-sm">
        <li v-for="f in data.vat.foreign" :key="f.invoice.id" class="grid gap-2 py-2 sm:grid-cols-2 sm:items-center">
          <div class="min-w-0">
            <NuxtLink :to="`/erp/incoming-invoice?id=${f.invoice.id}`" class="font-medium text-highlighted hover:underline">
              {{ f.invoice.supplierName }} · {{ f.invoice.number }}
            </NuxtLink>
            <p v-if="f.invoice.description">
              {{ f.invoice.description }}
            </p>
            <p class="text-xs text-muted">
              {{ day(f.invoice.issueDate) }} · {{ f.invoice.supplierCountry ?? 'Land fehlt' }} · {{ f.suggestion.reason }}
              <UBadge v-if="f.invoice.vatCase === null && !f.suggestion.sure" color="warning" variant="subtle" label="prüfen" class="ml-1" />
            </p>
          </div>
          <USelect
            :model-value="f.invoice.vatCase ?? 'auto'" :items="caseItems(f.suggestion)" class="w-full" :loading="busy === `case-${f.invoice.id}`"
            :aria-label="`Steuerfall ${f.invoice.supplierName} ${f.invoice.number}`"
            @update:model-value="(v: string) => setCase(f.invoice, v)" />
        </li>
      </ul>
      </template>
    </UCard>
  </div>
</template>
