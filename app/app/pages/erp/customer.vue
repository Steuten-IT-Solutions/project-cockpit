<script setup lang="ts">
import { CUSTOMER_KINDS, day, euro, INVOICE_STATES, ORDER_STATES, QUOTE_STATES, SUBSCRIPTION_INTERVALS } from '#shared/lib/erp'
import { LANGUAGES } from '#shared/lib/language'
import type { PartnerFigures } from '#shared/lib/masterData'
import { conditionsText } from '#shared/lib/paymentTerms'
import { SALUTATIONS } from '#shared/lib/personName'
import type { Choice, Customer, CustomerCategory, InvoiceSummary, PaymentTerm, SalesDocument, Subscription, VatIdCheck } from '#shared/types/erp'

// One customer: its master data (editable), key figures, and everything that refers to it.
// ?id=new creates a customer ("Anlegen"); then the page switches to the new customer's address,
// where every change is saved automatically.
interface Page {
  customer: Customer
  projects: Choice[]
  paymentTerms: PaymentTerm[]
  categories: CustomerCategory[]
  invoices: InvoiceSummary[]
  documents: Omit<SalesDocument, 'lines'>[]
  subscriptions: Subscription[]
  figures: PartnerFigures
  today: string
  vatChecks: VatIdCheck[]
  vatCheckable: boolean
}
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
// A new customer only needs the projects, payment terms and categories for the form; the list endpoint has them.
const { data, refresh, error } = await useFetch<Page | { projects: Choice[], paymentTerms: PaymentTerm[], categories: CustomerCategory[] }>(() => (isNew.value ? '/api/erp/customers' : `/api/erp/customers/${encodeURIComponent(id.value)}`))
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Diesen Kunden gibt es nicht.', fatal: true })
}
const page = computed(() => (data.value !== undefined && data.value !== null && 'customer' in data.value ? data.value : null))
const customer = computed(() => page.value?.customer ?? null)
useHead({ title: computed(() => `${customer.value?.name ?? 'Neuer Kunde'} · Cockpit`) })
const { busy, run } = useAction()

const NONE = 'none'
const form = reactive({ kind: 'business', name: '', salutation: NONE, firstName: '', lastName: '', contactSalutation: NONE, contactFirstName: '', contactLastName: '', street: '', postcode: '', city: '', country: 'DE', language: 'de', email: '', vatId: '', projectId: NONE, note: '', paymentTermId: NONE, categoryId: NONE })
function fill() {
  const c = customer.value
  Object.assign(form, {
    kind: c?.kind ?? 'business', name: c?.kind === 'private' ? '' : c?.name ?? '', salutation: c?.salutation ?? NONE, firstName: c?.firstName ?? '', lastName: c?.lastName ?? '',
    contactSalutation: c?.contactSalutation ?? NONE, contactFirstName: c?.contactFirstName ?? '', contactLastName: c?.contactLastName ?? '', street: c?.street ?? '', postcode: c?.postcode ?? '', city: c?.city ?? '',
    country: c?.country ?? 'DE', language: c?.language ?? 'de', email: c?.email ?? '', vatId: c?.vatId ?? '',
    projectId: c?.projectId != null ? String(c.projectId) : NONE, note: c?.note ?? '',
    paymentTermId: c?.paymentTermId != null ? String(c.paymentTermId) : NONE,
    categoryId: c?.categoryId != null ? String(c.categoryId) : NONE,
  })
}
// Refilled only when another customer is opened, not after each automatic save: the form
// already shows what was saved, and refilling would undo what was typed meanwhile.
watch(() => customer.value?.id, () => {
  fill()
  auto.reset()
})

// Anrede: NONE = none given (e-mails then greet with the name, or "Sehr geehrte Damen und Herren").
const salutationItems = [{ value: NONE, label: '– keine –' }, ...Object.entries(SALUTATIONS).map(([value, label]) => ({ value, label }))]
const kindItems = Object.entries(CUSTOMER_KINDS).map(([value, label]) => ({ value, label }))
const languageItems = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))
const projectItems = computed(() => [{ value: NONE, label: '– keins –' }, ...(data.value?.projects ?? []).map(p => ({ value: String(p.id), label: p.name }))])
// Payment terms: NONE = the default term. Archived terms are offered only if the customer has one.
const termItems = computed(() => {
  const terms = data.value?.paymentTerms ?? []
  const standard = terms.find(t => t.isDefault)
  return [
    { value: NONE, label: standard ? `Standard (${standard.name})` : 'Standard' },
    ...terms.filter(t => !t.archived || String(t.id) === form.paymentTermId).map(t => ({ value: String(t.id), label: `${t.name} · ${conditionsText(t)}` })),
  ]
})
// Customer categories for category prices; archived ones only if the customer has one.
const categoryItems = computed(() => [
  { value: NONE, label: '– keine –' },
  ...(data.value?.categories ?? []).filter(c => !c.archived || String(c.id) === form.categoryId).map(c => ({ value: String(c.id), label: c.name })),
])
const formError = ref<string | null>(null)

function body() {
  return { ...form, salutation: form.salutation === NONE ? '' : form.salutation, contactSalutation: form.contactSalutation === NONE ? '' : form.contactSalutation,
    projectId: form.projectId === NONE ? '' : form.projectId, paymentTermId: form.paymentTermId === NONE ? '' : form.paymentTermId,
    categoryId: form.categoryId === NONE ? '' : form.categoryId }
}

// An existing customer saves itself shortly after each change (no button); reloading the
// page data afterwards updates the title and the figures.
fill()
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/customers/${id.value}`, body())
  },
  saved: refresh,
  enabled: () => !isNew.value && customer.value !== null,
})

// A new customer is created with the "Anlegen" button; from then on it saves itself.
async function create() {
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/customers', body())
    useNotice().ok(result.message)
    // Replace: "back" from the new customer leads to the list, not to an empty form.
    await navigateTo(`/erp/customer?id=${result.id}`, { replace: true })
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
// Enter in a field: create the new customer, or save an existing one right away.
function submit() {
  if (isNew.value) void create()
  else void auto.flush()
}

async function archive() {
  const c = customer.value
  if (c === null) return
  if (await run('archive', () => cockpitPost(`/api/erp/customers/${c.id}/archive`, { archived: !c.archived })) !== null) await refresh()
}

// The BZSt check of the customer's EU VAT id. Unsaved changes are saved first, so the id
// that is checked is the one in the form.
const { time } = useFormat()
async function checkVatId() {
  if (!(await auto.flush())) return
  await run('vat-check', () => cockpitPost(`/api/erp/customers/${id.value}/vat-check`))
  // Also after a refusal: the answer was stored and belongs in the list.
  await refresh()
}
const VAT_OUTCOMES: Record<string, { label: string, tone: 'success' | 'error' | 'warning' }> = {
  valid: { label: 'gültig', tone: 'success' },
  invalid: { label: 'ungültig', tone: 'error' },
  failed: { label: 'nicht geprüft', tone: 'warning' },
}
// The qualified answer per field, as the BZSt gives it.
const VAT_RESULTS: Record<string, string> = { A: 'stimmt', B: 'weicht ab', C: 'nicht angefragt', D: 'vom Land nicht geliefert' }
function vatResults(c: VatIdCheck): string {
  const fields: [string, string | null][] = [['Name', c.resultName], ['Straße', c.resultStreet], ['PLZ', c.resultPostcode], ['Ort', c.resultCity]]
  return fields.filter(([, v]) => v !== null).map(([k, v]) => `${k} ${VAT_RESULTS[v!] ?? v}`).join(' · ')
}

const SALES_COLORS: Record<string, 'neutral' | 'info' | 'success' | 'error'> = { draft: 'neutral', sent: 'info', accepted: 'success', rejected: 'error', invoiced: 'success' }
const salesLabel = (d: Omit<SalesDocument, 'lines'>) => (d.kind === 'quote' ? QUOTE_STATES : ORDER_STATES)[d.status] ?? d.status
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div>
      <UButton to="/erp/customers" color="neutral" variant="link" icon="i-lucide-arrow-left" class="-ml-2.5">
        Kunden
      </UButton>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <PageTitle :icon="form.kind === 'private' ? 'i-lucide-user' : 'i-lucide-building-2'">
        {{ customer?.name ?? 'Neuer Kunde' }}
        <UBadge v-if="customer?.archived" color="neutral" variant="subtle" label="archiviert" class="ml-2 align-middle" />
      </PageTitle>
      <div v-if="customer" class="flex flex-wrap gap-2">
        <UButton :to="`/erp/invoice?id=new&customer=${customer.id}`" icon="i-lucide-receipt-text" :disabled="customer.archived">
          Rechnung
        </UButton>
        <UButton :to="`/erp/sales-document?id=new&kind=quote&customer=${customer.id}`" icon="i-lucide-file-pen-line" color="neutral" variant="outline" :disabled="customer.archived">
          Angebot
        </UButton>
        <UButton :to="`/erp/signatures?customer=${customer.id}`" icon="i-lucide-signature" color="neutral" variant="outline" :disabled="customer.archived">
          Unterschrift
        </UButton>
        <UButton color="neutral" variant="ghost" :icon="customer.archived ? 'i-lucide-archive-restore' : 'i-lucide-archive'" :loading="busy === 'archive'" @click="archive">
          {{ customer.archived ? 'Aktivieren' : 'Archivieren' }}
        </UButton>
      </div>
    </div>

    <PartnerFigures v-if="page" :figures="page.figures" open-label="Offen" />

    <div class="grid gap-4 lg:grid-cols-2">
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Stammdaten
          </h2>
        </template>
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" class="mb-4" role="alert" />
        <form class="space-y-3" @submit.prevent="submit">
          <UFormField label="Art">
            <USelect v-model="form.kind" :items="kindItems" class="w-full" />
          </UFormField>
          <template v-if="form.kind === 'business'">
            <UFormField label="Firma" required>
              <UInput v-model="form.name" :maxlength="100" class="w-full" />
            </UFormField>
            <!-- The contact person: printed in the address block and greeted in e-mails ({anrede}). -->
            <fieldset class="space-y-3">
              <legend class="mb-1 text-sm font-medium text-default">
                Ansprechpartner <span class="font-normal text-muted">(optional)</span>
              </legend>
              <div class="grid gap-3 sm:grid-cols-[8rem_1fr_1fr]">
                <UFormField label="Anrede">
                  <USelect v-model="form.contactSalutation" :items="salutationItems" class="w-full" />
                </UFormField>
                <UFormField label="Vorname">
                  <UInput v-model="form.contactFirstName" :maxlength="100" autocomplete="off" class="w-full" />
                </UFormField>
                <UFormField label="Nachname">
                  <UInput v-model="form.contactLastName" :maxlength="100" autocomplete="off" class="w-full" />
                </UFormField>
              </div>
            </fieldset>
          </template>
          <div v-else class="grid gap-3 sm:grid-cols-[8rem_1fr_1fr]">
            <UFormField label="Anrede">
              <USelect v-model="form.salutation" :items="salutationItems" class="w-full" />
            </UFormField>
            <UFormField label="Vorname">
              <UInput v-model="form.firstName" :maxlength="100" autocomplete="off" class="w-full" />
            </UFormField>
            <UFormField label="Nachname" required>
              <UInput v-model="form.lastName" :maxlength="100" autocomplete="off" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Straße und Hausnummer" required>
            <UInput v-model="form.street" :maxlength="100" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-3 gap-3">
            <UFormField label="PLZ" required>
              <UInput v-model="form.postcode" :maxlength="10" :inputmode="form.country === 'DE' ? 'numeric' : 'text'" class="w-full" />
            </UFormField>
            <UFormField label="Ort" required class="col-span-2">
              <UInput v-model="form.city" :maxlength="100" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Land">
            <CountrySelect v-model="form.country" />
          </UFormField>
          <UFormField label="E-Mail für Rechnungen" hint="optional">
            <UInput v-model="form.email" type="email" :maxlength="190" class="w-full" />
          </UFormField>
          <UFormField label="Sprache" help="Sprache der Belege (Rechnung, Angebot, Auftragsbestätigung, Storno, Mahnungen) und der E-Mails an diesen Kunden. Bereits ausgestellte Belege bleiben in ihrer Sprache.">
            <USelect v-model="form.language" :items="languageItems" class="w-full" />
          </UFormField>
          <UFormField v-if="form.kind === 'business'" label="USt-IdNr." hint="optional">
            <UInput v-model="form.vatId" :maxlength="20" placeholder="DE123456789" class="w-full" />
          </UFormField>
          <UFormField label="Projekt" hint="optional, wird bei neuen Rechnungen vorgeschlagen">
            <USelect v-model="form.projectId" :items="projectItems" class="w-full" />
          </UFormField>
          <UFormField label="Zahlungsbedingung" hint="für neue Rechnungen">
            <USelect v-model="form.paymentTermId" :items="termItems" class="w-full" />
            <template #help>
              <NuxtLink to="/erp/payment-terms" class="underline">
                Zahlungsbedingungen verwalten
              </NuxtLink>
            </template>
          </UFormField>
          <UFormField label="Kundenkategorie" hint="optional, für Preise je Kategorie">
            <USelect v-model="form.categoryId" :items="categoryItems" class="w-full" />
            <template #help>
              <NuxtLink to="/erp/customer-categories" class="underline">
                Kundenkategorien verwalten
              </NuxtLink>
            </template>
          </UFormField>
          <UFormField label="Notiz" hint="optional">
            <UInput v-model="form.note" :maxlength="255" class="w-full" />
          </UFormField>
          <p v-if="!isNew" class="text-xs text-muted">
            Änderungen gelten für Entwürfe und neue Belege. Festgeschriebene Rechnungen behalten die Adresse, mit der sie ausgestellt wurden.
          </p>
          <UButton v-if="isNew" type="submit" :loading="busy === 'save'">
            Anlegen
          </UButton>
          <AutoSaveStatus v-else :auto="auto" />
        </form>
      </UCard>

      <!-- On phones the records come first, the form after them; side by side on wide screens. -->
      <div v-if="page" class="order-first space-y-4 lg:order-none">
        <UCard v-if="page.vatCheckable || page.vatChecks.length > 0">
          <template #header>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="font-semibold text-highlighted">
                Prüfung der USt-IdNr.
              </h2>
              <UButton v-if="page.vatCheckable" size="sm" color="neutral" variant="outline" icon="i-lucide-shield-check" :loading="busy === 'vat-check'" @click="checkVatId">
                Jetzt prüfen
              </UButton>
            </div>
          </template>
          <p class="mb-3 text-xs text-muted">
            Beim Bundeszentralamt für Steuern (qualifizierte Bestätigung mit Name und Adresse). Läuft automatisch, bevor eine Rechnung an diesen Kunden festgeschrieben wird; eine ungültige USt-IdNr. verhindert das Festschreiben. Jede Antwort bleibt als Nachweis gespeichert.
          </p>
          <p v-if="page.vatChecks.length === 0" class="text-sm text-muted">
            Noch nicht geprüft.
          </p>
          <ul v-else class="divide-y divide-default text-sm">
            <li v-for="c in page.vatChecks" :key="c.id" class="space-y-0.5 py-2">
              <div class="flex flex-wrap items-center gap-2">
                <strong>{{ c.vatId }}</strong>
                <UBadge :color="VAT_OUTCOMES[c.outcome]!.tone" variant="subtle" size="sm" :label="VAT_OUTCOMES[c.outcome]!.label" />
                <span class="text-muted">{{ time(c.queriedAt ?? c.createdAt) }}</span>
              </div>
              <p>{{ c.message }}</p>
              <p v-if="vatResults(c)" class="text-muted">
                {{ vatResults(c) }}
              </p>
              <p class="text-xs text-muted">
                <span v-if="c.queryId">Abfrage-ID {{ c.queryId }}</span><span v-if="c.validFrom"> · gültig ab {{ day(c.validFrom) }}</span><span v-if="c.validUntil"> · bis {{ day(c.validUntil) }}</span><span v-if="c.invoiceId"> · beim Festschreiben einer Rechnung</span>
              </p>
            </li>
          </ul>
        </UCard>

        <CustomerAppointments v-if="customer" :customer="{ id: customer.id, name: customer.name }" />

        <UCard>
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Rechnungen
            </h2>
          </template>
          <p v-if="page.invoices.length === 0" class="text-sm text-muted">
            Noch keine Rechnungen.
          </p>
          <ul v-else class="divide-y divide-default">
            <li v-for="i in page.invoices" :key="i.id">
              <RecordRow
                :to="`/erp/invoice?id=${i.id}`"
                :icon="i.state === 'overdue' ? 'i-lucide-alarm-clock' : i.state === 'paid' ? 'i-lucide-circle-check' : i.state === 'draft' ? 'i-lucide-file-pen-line' : 'i-lucide-receipt-text'"
                :color="INVOICE_STATES[i.state]!.tone"
              >
                <strong>{{ i.number ?? 'Entwurf' }}</strong>
                <template #detail>
                  {{ i.issueDate ? `vom ${day(i.issueDate)}` : `Leistung ${day(i.deliveryDate)}` }}<span v-if="i.dueDate && i.type === '380' && (i.state === 'open' || i.state === 'overdue')"> · fällig {{ day(i.dueDate) }}</span>
                </template>
                <template #aside>
                  <strong class="tabular-nums">{{ euro(i.grossCents) }}</strong>
                  <UBadge :color="INVOICE_STATES[i.state]!.tone" variant="subtle" size="sm" :label="INVOICE_STATES[i.state]!.label" />
                </template>
              </RecordRow>
            </li>
          </ul>
        </UCard>

        <UCard v-if="page.documents.length > 0">
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Angebote & Aufträge
            </h2>
          </template>
          <ul class="divide-y divide-default">
            <li v-for="d in page.documents" :key="d.id">
              <RecordRow :to="`/erp/sales-document?id=${d.id}`" :icon="d.kind === 'quote' ? 'i-lucide-file-pen-line' : 'i-lucide-file-check'" :color="SALES_COLORS[d.status] ?? 'neutral'">
                <strong>{{ d.number ?? 'Entwurf' }}</strong> <span class="ml-1 text-muted">{{ d.kind === 'quote' ? 'Angebot' : 'Auftragsbestätigung' }}</span>
                <template #detail>
                  <template v-if="d.issueDate">
                    vom {{ day(d.issueDate) }}
                  </template>
                  <span v-if="d.invoiceNumber"> · Rechnung {{ d.invoiceNumber }}</span>
                </template>
                <template #aside>
                  <strong class="tabular-nums">{{ euro(d.grossCents) }}</strong>
                  <UBadge :color="SALES_COLORS[d.status] ?? 'neutral'" variant="subtle" size="sm" :label="salesLabel(d)" />
                </template>
              </RecordRow>
            </li>
          </ul>
        </UCard>

        <UCard v-if="page.subscriptions.length > 0">
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Wiederkehrende Rechnungen
            </h2>
          </template>
          <ul class="divide-y divide-default">
            <li v-for="s in page.subscriptions" :key="s.id">
              <RecordRow :to="`/erp/subscriptions?edit=${s.id}`" icon="i-lucide-repeat" :color="s.active ? 'primary' : 'neutral'">
                <strong>{{ s.name }}</strong>
                <template #detail>
                  {{ SUBSCRIPTION_INTERVALS[s.intervalMonths] }} · {{ s.active ? `nächste ${day(s.nextDate)}` : 'pausiert' }}
                </template>
              </RecordRow>
            </li>
          </ul>
        </UCard>
      </div>
    </div>
  </div>
</template>
