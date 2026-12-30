<script setup lang="ts">
import { day, euro, ibanText, incomingAmount } from '#shared/lib/erp'
import type { BankCandidate, BankFile, BankIncomeCandidate, BankTransaction } from '#shared/types/erp'

// Kontoauszüge: CAMT files from the bank, to see which debit paid which incoming invoice and
// which invoice a customer paid.
// The business account (the IBAN of the settings) is stored completely, so a debit without an
// invoice stays visible here until it is assigned or set aside. A private account is only read:
// the page shows the bookings that may belong to an incoming invoice, and only the ones confirmed
// here are stored; the file and every other private booking are dropped by the server.
useHead({ title: 'Kontoauszüge · Cockpit' })

type Row = BankTransaction & { suggestion: BankCandidate | null, candidates: BankCandidate[], incomeSuggestion: BankIncomeCandidate | null, incomeCandidates: BankIncomeCandidate[] }
interface OutgoingInfo { id: number, customerName: string, number: string | null, issueDate: string | null, grossCents: number, openCents: number, matchable: boolean }
interface InvoiceInfo { id: number, supplierName: string, number: string, kind: string, issueDate: string, grossCents: number, currency: string, originalNetCents: number | null, originalTaxCents: number | null, status: string, matchable: boolean }
interface Page { transactions: Row[], files: BankFile[], invoices: InvoiceInfo[], outgoing: OutgoingInfo[], businessIban: string | null, today: string }
/** A booking of a private account offered for assignment; nothing of it is stored yet. */
interface PreviewBooking {
  key: string
  bookingDate: string
  amountCents: number
  counterpartyName: string | null
  purpose: string | null
  bookingText: string | null
  suggestion: BankCandidate | null
  candidates: BankCandidate[]
}

const { data, refresh } = await useFetch<Page>('/api/erp/bank')
const { busy, run } = useAction()
const notice = useNotice()
const route = useRoute()

const invoiceById = computed(() => new Map((data.value?.invoices ?? []).map(i => [i.id, i])))
function invoiceLabel(id: number | null): string {
  const i = id === null ? undefined : invoiceById.value.get(id)
  if (i === undefined) return 'Eingangsrechnung'
  return `${i.supplierName} · ${i.number} · ${incomingAmount(i)} vom ${day(i.issueDate)}${i.status === 'paid' ? ' (schon als bezahlt markiert)' : ''}`
}
const outgoingById = computed(() => new Map((data.value?.outgoing ?? []).map(i => [i.id, i])))
function outgoingLabel(id: number | null): string {
  const i = id === null ? undefined : outgoingById.value.get(id)
  if (i === undefined) return 'Rechnung'
  return `${i.customerName} · ${i.number} · ${euro(i.grossCents)} vom ${day(i.issueDate)}${i.openCents > 0 && i.openCents !== i.grossCents ? ` (offen ${euro(i.openCents)})` : ''}`
}
/** Who and what, in one line: the name and the Verwendungszweck. */
const bookingTitle = (b: { counterpartyName: string | null, bookingText: string | null }) => b.counterpartyName ?? b.bookingText ?? 'ohne Namen'

// ---- Upload --------------------------------------------------------------------------------
const fileInput = ref<HTMLInputElement | null>(null)
const file = ref<File | null>(null)
const uploadError = ref<string | null>(null)
const preview = ref<{ bookings: PreviewBooking[], skipped: number, accounts: string[] } | null>(null)
/** The invoice chosen per booking key of the preview; '' = not assigned. */
const chosen = ref<Record<string, string>>({})

function pickFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
  preview.value = null
  uploadError.value = null
}

async function send(assignments: { key: string, invoiceId: number }[] | null) {
  if (file.value === null) {
    uploadError.value = 'Bitte eine Datei wählen.'
    return null
  }
  uploadError.value = null
  const body = new FormData()
  body.append('file', file.value)
  if (assignments !== null) body.append('assignments', JSON.stringify(assignments))
  busy.value = 'upload'
  try {
    return await $fetch<{ kind: 'business' | 'private', stored: boolean, message?: string, bookings?: PreviewBooking[], skipped?: number, accounts?: string[] }>('/api/erp/bank', {
      method: 'POST', body, headers: { 'X-CSRF-Token': useCockpitSession().value?.csrf ?? '' },
    })
  }
  catch (e) {
    uploadError.value = errorMessage(e)
    return null
  }
  finally {
    busy.value = null
  }
}

function clearUpload() {
  file.value = null
  preview.value = null
  if (fileInput.value) fileInput.value.value = ''
}

async function upload() {
  const result = await send(null)
  if (result === null) return
  if (result.stored) {
    notice.ok(result.message ?? 'Eingelesen.')
    clearUpload()
    await refresh()
    return
  }
  // A private account: show what fits, preselect the sure suggestions.
  preview.value = { bookings: result.bookings ?? [], skipped: result.skipped ?? 0, accounts: result.accounts ?? [] }
  chosen.value = Object.fromEntries(preview.value.bookings.map(b => [b.key, b.suggestion === null ? '' : String(b.suggestion.invoiceId)]))
}

// A statement dropped in the Ablage (pages/erp/inbox.vue) arrives here to be read at once.
onMounted(() => {
  const handed = takeHandedFile('/erp/bank')
  if (handed === null) return
  file.value = handed
  void upload()
})

const chosenCount = computed(() => Object.values(chosen.value).filter(v => v !== '').length)
const doubleChoice = computed(() => {
  const ids = Object.values(chosen.value).filter(v => v !== '')
  return new Set(ids).size !== ids.length
})

async function savePrivate() {
  const assignments = Object.entries(chosen.value).filter(([, v]) => v !== '').map(([key, v]) => ({ key, invoiceId: Number(v) }))
  const result = await send(assignments)
  if (result === null) return
  notice.ok(result.message ?? 'Gespeichert.')
  clearUpload()
  await refresh()
}

const previewItems = (b: PreviewBooking) => [
  { value: '', label: 'Nicht zuordnen (privat, wird verworfen)' },
  ...b.candidates.map(c => ({ value: String(c.invoiceId), label: `${invoiceLabel(c.invoiceId)} (${c.reasons.join(', ')})` })),
]

// ---- Stored bookings -----------------------------------------------------------------------
const FILTERS = [['open', 'Offen'], ['matched', 'Zugeordnet'], ['ignored', 'Beiseitegelegt'], ['all', 'Alle']] as const
type Filter = typeof FILTERS[number][0]
const filter = ref<Filter>(FILTERS.some(f => f[0] === route.query.filter) ? route.query.filter as Filter : 'open')
const list = computed(() => (data.value?.transactions ?? []).filter(t => filter.value === 'all' || t.status === filter.value))
const openDebits = computed(() => (data.value?.transactions ?? []).filter(t => t.status === 'open' && t.amountCents < 0).length)

const openCredits = computed(() => (data.value?.transactions ?? []).filter(t => t.status === 'open' && t.amountCents > 0).length)

/**
 * The invoices to choose from by hand: of the fitting kind, the candidates first. Money coming
 * in pays an own invoice ("out-…") or is a supplier's refund ("in-…").
 */
function choiceItems(t: Row) {
  const own = t.amountCents > 0 && t.accountKind === 'business'
    ? [...new Set([...t.incomeCandidates.map(c => c.invoiceId), ...(data.value?.outgoing ?? []).filter(i => i.matchable).map(i => i.id)])]
        .map(id => ({ value: `out-${id}`, label: outgoingLabel(id) }))
    : []
  const kind = t.amountCents < 0 ? 'invoice' : 'credit'
  const first = t.candidates.map(c => c.invoiceId)
  const rest = (data.value?.invoices ?? []).filter(i => i.matchable && i.kind === kind && !first.includes(i.id)).map(i => i.id)
  return [...own, ...[...first, ...rest].map(id => ({ value: `in-${id}`, label: `${t.amountCents > 0 ? 'Gutschrift: ' : ''}${invoiceLabel(id)}` }))]
}
const manual = ref<Record<number, string>>({})
const ignoring = ref<number | null>(null)
const ignoreReason = ref('')

async function match(t: Row, choice: string) {
  const id = Number(choice.split('-')[1])
  if (await run(`match-${t.id}`, () => cockpitPost(`/api/erp/bank/${t.id}/match`, choice.startsWith('out-') ? { outgoingId: id } : { invoiceId: id })) !== null) {
    manual.value = Object.fromEntries(Object.entries(manual.value).filter(([k]) => k !== String(t.id)))
    await refresh()
  }
}
async function unmatch(t: Row) {
  if (await run(`unmatch-${t.id}`, () => cockpitPost(`/api/erp/bank/${t.id}/unmatch`, {})) !== null) await refresh()
}
async function ignore(t: Row) {
  if (await run(`ignore-${t.id}`, () => cockpitPost(`/api/erp/bank/${t.id}/ignore`, { reason: ignoreReason.value })) !== null) {
    ignoring.value = null
    ignoreReason.value = ''
    await refresh()
  }
}
async function reopen(t: Row) {
  if (await run(`reopen-${t.id}`, () => cockpitPost(`/api/erp/bank/${t.id}/reopen`, {})) !== null) await refresh()
}

const { open: openFile, busy: fileBusy } = useOpenFile()
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Kontoauszüge
    </PageTitle>
    <p class="max-w-3xl text-sm text-muted">
      Lade den Kontoauszug als CAMT-Datei hoch (im Online-Banking meist „Export“ → „CAMT“ oder „camt.053“, auch als ZIP)
      oder bei Revolut den Kontoauszug als CSV oder Excel (Revolut Pro bietet kein CAMT).
      Das Cockpit sucht die Eingangsrechnungen, die eine Abbuchung bezahlt hat. Erst wenn du eine Zuordnung bestätigst,
      gilt die Rechnung als bezahlt, am Buchungstag und mit dem abgebuchten Betrag.
      Geldeingänge auf dem Geschäftskonto ordnest du genauso deinen Rechnungen an Kunden zu.
    </p>

    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Datei einlesen
        </h2>
      </template>
      <div class="space-y-3">
        <ul class="space-y-1 text-sm text-muted">
          <li>
            <strong class="text-highlighted">Geschäftskonto</strong>
            <template v-if="data.businessIban">
              ({{ ibanText(data.businessIban) }}, aus den Einstellungen, bei einer Revolut-CSV das Produkt „Pro“):
            </template>
            <template v-else>
              (keine IBAN in den Einstellungen; bei einer Revolut-CSV das Produkt „Pro“):
            </template>
            Datei und alle Buchungen werden gespeichert. Buchungen ohne Rechnung bleiben offen, bis du sie zuordnest oder beiseitelegst.
          </li>
          <li>
            <strong class="text-highlighted">Jedes andere Konto gilt als Privatkonto:</strong>
            Du siehst nur die Abbuchungen, die zu einer Eingangsrechnung passen. Gespeichert werden nur die, die du zuordnest,
            als „privat bezahlt (Einlage)“. Die Datei und alle anderen Umsätze werden verworfen.
          </li>
        </ul>
        <UAlert v-if="uploadError" color="error" variant="subtle" :title="uploadError" role="alert" />
        <div class="flex flex-wrap items-center gap-2">
          <input
ref="fileInput" type="file" accept=".xml,.zip,.csv,.xlsx,application/xml,text/xml,application/zip,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            class="block w-full max-w-md text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-primary/15 file:px-4 file:py-2.5 file:font-medium file:text-primary"
            aria-label="Kontoauszug-Datei" @change="pickFile">
          <UButton v-if="preview === null" icon="i-lucide-upload" :loading="busy === 'upload'" :disabled="file === null" @click="upload">
            Einlesen
          </UButton>
        </div>
      </div>
    </UCard>

    <UCard v-if="preview">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Privatkonto{{ preview.accounts.length > 0 ? ` ${preview.accounts.map(ibanText).join(', ')}` : '' }}: passende Abbuchungen
        </h2>
      </template>
      <div class="space-y-3">
        <p class="text-sm text-muted">
          Noch ist nichts gespeichert. {{ preview.skipped }} {{ preview.skipped === 1 ? 'Umsatz passt' : 'Umsätze passen' }} zu keiner Eingangsrechnung
          oder {{ preview.skipped === 1 ? 'ist' : 'sind' }} schon gespeichert und {{ preview.skipped === 1 ? 'wird' : 'werden' }} nicht übernommen.
        </p>
        <p v-if="preview.bookings.length === 0" class="text-sm">
          Keine Abbuchung passt zu einer offenen Eingangsrechnung (gleicher Betrag, Rechnungsnummer im Verwendungszweck oder, bei Rechnungen in Fremdwährung ohne Euro-Betrag, der Name des Lieferanten).
        </p>
        <ul v-else class="divide-y divide-default">
          <li v-for="b in preview.bookings" :key="b.key" class="space-y-2 py-3">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <p class="min-w-0">
                <span class="font-medium text-highlighted">{{ bookingTitle(b) }}</span>
                <span class="text-sm text-muted"> · {{ day(b.bookingDate) }}</span>
              </p>
              <span class="font-medium tabular-nums" :class="b.amountCents < 0 ? 'text-error' : 'text-success'">{{ euro(b.amountCents) }}</span>
            </div>
            <p v-if="b.purpose" class="break-words text-xs text-muted">
              {{ b.purpose }}
            </p>
            <USelect v-model="chosen[b.key]" :items="previewItems(b)" class="w-full" :aria-label="`Zuordnung für ${bookingTitle(b)}`" />
          </li>
        </ul>
        <UAlert v-if="doubleChoice" color="warning" variant="subtle" title="Eine Rechnung ist mehreren Abbuchungen zugeordnet. Jede Rechnung kann nur einmal bezahlt werden." />
        <div class="flex flex-wrap gap-2">
          <UButton icon="i-lucide-check" :loading="busy === 'upload'" :disabled="chosenCount === 0 || doubleChoice" @click="savePrivate">
            {{ chosenCount === 1 ? '1 Zuordnung speichern' : `${chosenCount} Zuordnungen speichern` }}
          </UButton>
          <UButton color="neutral" variant="ghost" @click="clearUpload">
            Verwerfen, nichts speichern
          </UButton>
        </div>
      </div>
    </UCard>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
v-for="f in FILTERS" :key="f[0]" size="xs" :color="filter === f[0] ? 'primary' : 'neutral'" :variant="filter === f[0] ? 'solid' : 'outline'"
        @click="filter = f[0]">
        {{ f[1] }}
      </UButton>
      <span v-if="openDebits > 0" class="text-sm text-muted">{{ openDebits }} {{ openDebits === 1 ? 'Abbuchung' : 'Abbuchungen' }} ohne Rechnung</span>
      <span v-if="openCredits > 0" class="text-sm text-muted">{{ openCredits }} {{ openCredits === 1 ? 'Geldeingang' : 'Geldeingänge' }} ohne Rechnung</span>
    </div>

    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        {{ filter === 'open' ? 'Keine offenen Buchungen.' : 'Keine Buchungen.' }}
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="t in list" :key="t.id" class="space-y-2 py-3">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <p class="min-w-0">
              <span class="font-medium text-highlighted">{{ bookingTitle(t) }}</span>
              <span class="text-sm text-muted"> · {{ day(t.bookingDate) }}</span>
              <UBadge v-if="t.accountKind === 'private'" color="warning" variant="subtle" size="sm" label="Privatkonto" class="ml-1 align-middle" />
            </p>
            <span class="font-medium tabular-nums" :class="t.amountCents < 0 ? 'text-error' : 'text-success'">{{ euro(t.amountCents) }}{{ t.currency === 'EUR' ? '' : ` ${t.currency}` }}</span>
          </div>
          <p v-if="t.purpose || t.bookingText" class="break-words text-xs text-muted">
            {{ [t.bookingText, t.purpose].filter(v => v).join(' · ') }}
          </p>

          <template v-if="t.status === 'matched'">
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <UIcon name="i-lucide-circle-check" class="text-success" />
              <NuxtLink v-if="t.invoiceId" :to="`/erp/invoice?id=${t.invoiceId}`" class="underline">
                {{ outgoingLabel(t.invoiceId) }}
              </NuxtLink>
              <NuxtLink v-else :to="`/erp/incoming-invoice?id=${t.incomingInvoiceId}`" class="underline">
                {{ invoiceLabel(t.incomingInvoiceId) }}
              </NuxtLink>
              <UButton size="xs" color="neutral" variant="ghost" :loading="busy === `unmatch-${t.id}`" @click="unmatch(t)">
                Zuordnung lösen
              </UButton>
            </div>
          </template>

          <template v-else-if="t.status === 'ignored'">
            <div class="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>Beiseitegelegt: {{ t.ignoredReason }}</span>
              <UButton size="xs" color="neutral" variant="ghost" :loading="busy === `reopen-${t.id}`" @click="reopen(t)">
                Wieder öffnen
              </UButton>
            </div>
          </template>

          <template v-else>
            <div v-if="t.suggestion" class="flex flex-wrap items-center gap-2 rounded-md bg-primary/10 p-2 text-sm">
              <span>Passt zu <strong>{{ invoiceLabel(t.suggestion.invoiceId) }}</strong> ({{ t.suggestion.reasons.join(', ') }})</span>
              <UButton size="xs" icon="i-lucide-link" :loading="busy === `match-${t.id}`" @click="match(t, `in-${t.suggestion.invoiceId}`)">
                Zuordnen
              </UButton>
            </div>
            <div v-else-if="t.incomeSuggestion" class="flex flex-wrap items-center gap-2 rounded-md bg-primary/10 p-2 text-sm">
              <span>Passt zu <strong>{{ outgoingLabel(t.incomeSuggestion.invoiceId) }}</strong> ({{ t.incomeSuggestion.reasons.join(', ') }}<template v-if="t.incomeSuggestion.skontoCents > 0">: {{ euro(t.incomeSuggestion.skontoCents) }}</template>)</span>
              <UButton size="xs" icon="i-lucide-link" :loading="busy === `match-${t.id}`" @click="match(t, `out-${t.incomeSuggestion.invoiceId}`)">
                Zuordnen
              </UButton>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <USelect
v-model="manual[t.id]" :items="choiceItems(t)" :placeholder="t.amountCents > 0 ? 'Rechnung wählen …' : 'Andere Eingangsrechnung wählen …'" class="w-full sm:w-96"
                :aria-label="`Rechnung für ${bookingTitle(t)}`" />
              <UButton
v-if="manual[t.id]" size="xs" color="neutral" variant="outline" :loading="busy === `match-${t.id}`"
                @click="match(t, manual[t.id]!)">
                Zuordnen
              </UButton>
              <UButton v-if="t.amountCents < 0" size="xs" color="neutral" variant="ghost" icon="i-lucide-camera" to="/erp/incoming#erfassen">
                Beleg erfassen
              </UButton>
              <UButton size="xs" color="neutral" variant="ghost" @click="ignoring = ignoring === t.id ? null : t.id">
                Beiseitelegen …
              </UButton>
            </div>
            <form v-if="ignoring === t.id" class="flex flex-wrap items-end gap-2" @submit.prevent="ignore(t)">
              <UFormField label="Grund" help="z. B. Kontoführungsgebühr, Umbuchung, Steuerzahlung">
                <UInput v-model="ignoreReason" :maxlength="255" class="w-72" />
              </UFormField>
              <UButton type="submit" size="sm" :loading="busy === `ignore-${t.id}`">
                Beiseitelegen
              </UButton>
            </form>
          </template>
        </li>
      </ul>
    </UCard>

    <UCard v-if="data.files.length > 0">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Eingelesene Dateien (Geschäftskonto)
        </h2>
      </template>
      <ul class="divide-y divide-default text-sm">
        <li v-for="f in data.files" :key="f.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
          <span class="min-w-0 break-all">
            {{ f.fileName }}
            <span class="text-muted"> · {{ f.format }}{{ f.fromDate ? ` · ${day(f.fromDate)}` : '' }}{{ f.toDate && f.toDate !== f.fromDate ? ` bis ${day(f.toDate)}` : '' }} · {{ f.entries }} Buchungen</span>
          </span>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-download" :loading="fileBusy" @click="openFile(`/api/erp/bank/files/${f.id}`)">
            Datei
          </UButton>
        </li>
      </ul>
    </UCard>
  </div>
</template>
