<script setup lang="ts">
import { addDays, day, euro, type LineForm, lineToForm, ORDER_STATES, percentText, QUOTE_STATES, QUOTE_VALID_DAYS, quantity, UNITS } from '#shared/lib/erp'
import type { CatalogItem, Choice, Customer, SalesDocument, SignatureSummary } from '#shared/types/erp'

// One quote or order confirmation: edit the draft, issue it (number and PDF), send it,
// record the customer's answer and turn it into an order or an invoice.
interface Page {
  document?: SalesDocument
  customers: (Choice & { email: string | null, projectId: number | null, contactName: string | null })[]
  projects: Choice[]
  catalog: CatalogItem[]
  smallBusiness: boolean
  hasSettings: boolean
  today: string
}
const route = useRoute()
const id = computed(() => String(route.query.id ?? 'new'))
const isNew = computed(() => id.value === 'new')
const { data, refresh, error } = await useFetch<Page>(() => (isNew.value ? '/api/erp/sales/form' : `/api/erp/sales/${encodeURIComponent(id.value)}`))
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Dieses Dokument gibt es nicht.', fatal: true })
}
const doc = computed(() => data.value?.document ?? null)
const kind = computed<'quote' | 'order'>(() => doc.value?.kind ?? (route.query.kind === 'order' ? 'order' : 'quote'))
const title = computed(() => (kind.value === 'quote' ? 'Angebot' : 'Auftragsbestätigung'))
useHead({ title: computed(() => `${doc.value?.number ?? title.value} · Cockpit`) })
const { busy, run } = useAction()

const NONE = 'none'
const form = reactive({ customerId: '', projectId: NONE, validUntil: '', deliveryDate: '', note: '', lines: [] as LineForm[] })
function fill() {
  const d = doc.value
  const today = data.value?.today ?? ''
  Object.assign(form, {
    customerId: d ? String(d.customerId) : String(route.query.customer ?? ''), projectId: d?.projectId != null ? String(d.projectId) : NONE,
    validUntil: d?.validUntil ?? (kind.value === 'quote' && today ? addDays(today, QUOTE_VALID_DAYS) : ''),
    deliveryDate: d?.deliveryDate ?? '', note: d?.note ?? '', lines: d ? d.lines.map(lineToForm) : [],
  })
}
fill()
watch(() => data.value?.document?.id, () => {
  fill()
  auto.reset()
})
// The customer's contact person, printed below its name in the address.
const contactName = computed(() => data.value?.customers.find(c => String(c.id) === form.customerId)?.contactName ?? null)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the select: added to the choices (without reloading the form) and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...data.value.customers] }
  form.customerId = String(c.id)
}
const projectItems = computed(() => [{ value: NONE, label: '– kein Projekt –' }, ...(data.value?.projects ?? []).map(p => ({ value: String(p.id), label: p.name }))])
const formError = ref<string | null>(null)

const body = () => ({ kind: kind.value, ...form, projectId: form.projectId === NONE ? '' : form.projectId })
// A saved draft saves itself shortly after each change (no button). A new one is created
// with "Entwurf anlegen" (or by Vorschau/Ausstellen), then it switches to its own address.
const auto = useAutoSave({
  values: body,
  save: async () => {
    await cockpitSend('PUT', `/api/erp/sales/${id.value}`, body())
  },
  saved: refresh,
  enabled: () => !isNew.value && doc.value?.status === 'draft',
})

/** Makes sure the draft is stored as shown; its id, or null if that failed (the reason is shown). */
async function save(): Promise<number | null> {
  if (!isNew.value) return await auto.flush() ? Number(id.value) : null
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ id: number, message: string }>('POST', '/api/erp/sales', body())
    useNotice().ok(result.message)
    await navigateTo(`/erp/sales-document?id=${result.id}`, { replace: true })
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
  const tab = openTab()
  const saved = await save()
  if (saved === null) {
    tab?.close()
    return
  }
  await openFile(`/api/erp/sales/${saved}/preview`, tab)
}
async function issue() {
  const saved = await save()
  if (saved !== null && await run('issue', () => cockpitPost(`/api/erp/sales/${saved}/issue`)) !== null) await refresh()
}
async function remove() {
  // Unsaved changes of a draft that is being deleted need not be saved any more.
  auto.reset()
  if (await run('delete', () => cockpitSend('DELETE', `/api/erp/sales/${id.value}`)) !== null) await navigateTo('/erp/sales')
}

const sendTo = ref('')
watch(doc, (d) => { sendTo.value = d?.customerEmail ?? '' }, { immediate: true })
async function send() {
  await run('send', () => cockpitPost(`/api/erp/sales/${id.value}/send`, { to: sendTo.value }))
}
async function decide(status: 'accepted' | 'rejected' | 'sent') {
  if (await run(`decide-${status}`, () => cockpitPost(`/api/erp/sales/${id.value}/decide`, { status })) !== null) await refresh()
}
async function toOrder() {
  const result = await run('order', () => cockpitPost<{ id: number, message: string }>(`/api/erp/sales/${id.value}/order`))
  if (result !== null) await navigateTo(`/erp/sales-document?id=${result.id}`)
}
async function toInvoice() {
  const result = await run('invoice', () => cockpitPost<{ invoiceId: number, message: string }>(`/api/erp/sales/${id.value}/invoice`))
  if (result !== null) await navigateTo(`/erp/invoice?id=${result.invoiceId}`)
}
// Signatures the customer gave on site for this document (pages/erp/sign.vue).
const { data: signed, refresh: refreshSigned } = await useFetch<{ signatures: SignatureSummary[] }>(() => `/api/erp/signatures?document=${isNew.value ? 0 : encodeURIComponent(id.value)}`, { immediate: !isNew.value })
const signatures = computed(() => (signed.value?.signatures ?? []).filter(s => s.documentId === doc.value?.id))
const signature = computed(() => signatures.value.find(s => s.signedAt !== null) ?? null)
async function signOnSite() {
  // One that was prepared but not signed is used again.
  const open = signatures.value.find(s => s.signedAt === null)
  const signatureId = open?.id ?? (await run('sign', () => cockpitPost<{ id: number }>('/api/erp/signatures', { documentId: doc.value?.id })))?.id
  if (signatureId !== undefined) await navigateTo(`/erp/sign?id=${signatureId}`)
  else await refreshSigned()
}
const { time } = useFormat()
const statusLabel = computed(() => (kind.value === 'quote' ? QUOTE_STATES : ORDER_STATES)[doc.value?.status ?? 'draft'])
// Files open in a new tab, or as a download in the installed app (see useOpenFile).
const { open: openFile, openTab, busy: fileBusy } = useOpenFile()
</script>

<template>
  <div v-if="data" class="space-y-4">
    <NuxtLink to="/erp/sales" class="text-sm text-muted hover:underline">
      ← Angebote & Aufträge
    </NuxtLink>
    <div class="flex flex-wrap items-center gap-3">
      <PageTitle>
        {{ title }} {{ doc?.number ?? (isNew ? '(neu)' : '(Entwurf)') }}
      </PageTitle>
      <UBadge v-if="doc" variant="subtle" color="neutral" :label="statusLabel" />
    </div>
    <p v-if="doc?.quoteNumber" class="text-sm text-muted">
      Aus Angebot <NuxtLink :to="`/erp/sales-document?id=${doc.quoteId}`" class="underline">
        {{ doc.quoteNumber }}
      </NuxtLink>
    </p>

    <UCard v-if="doc === null || doc.status === 'draft'">
      <UAlert v-if="!data.hasSettings" color="warning" variant="subtle" title="Bitte trage zuerst deine Firmendaten unter Einstellungen ein." class="mb-4" />
      <UAlert v-if="formError" color="error" variant="subtle" :title="formError" class="mb-4" role="alert" />
      <form class="space-y-4" @submit.prevent="save()">
        <div class="grid gap-3 md:grid-cols-3">
          <UFormField label="Kunde" required :help="form.customerId === '' ? undefined : contactName ? `Ansprechpartner: ${contactName}` : 'Kein Ansprechpartner hinterlegt (beim Kunden eintragen).'">
            <CustomerPicker v-model="form.customerId" :items="customerItems" @created="customerCreated" />
          </UFormField>
          <UFormField label="Projekt" hint="optional">
            <USelect v-model="form.projectId" :items="projectItems" class="w-full" />
          </UFormField>
          <UFormField v-if="kind === 'quote'" label="Gültig bis">
            <UInput v-model="form.validUntil" type="date" class="w-full" />
          </UFormField>
          <UFormField v-else label="Leistung bis" hint="geplantes Ende">
            <UInput v-model="form.deliveryDate" type="date" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Hinweis" hint="optional, steht auf dem Dokument">
          <UTextarea v-model="form.note" :rows="2" :maxlength="2000" autoresize class="w-full" />
        </UFormField>
        <ErpLines v-model="form.lines" :catalog="data.catalog" :small-business="data.smallBusiness" :customer-id="form.customerId" :customers="data.customers" :day="form.deliveryDate" />
        <div class="flex flex-wrap gap-2 border-t border-default pt-4">
          <AutoSaveStatus v-if="!isNew" :auto="auto" class="w-full" />
          <UButton v-if="isNew" type="submit" :loading="busy === 'save'">
            Entwurf anlegen
          </UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-eye" @click="preview">
            Vorschau (PDF)
          </UButton>
          <UButton color="primary" variant="outline" icon="i-lucide-stamp" :loading="busy === 'issue'" @click="issue">
            Ausstellen
          </UButton>
          <UButton v-if="!isNew" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === 'delete'" @click="remove">
            Löschen
          </UButton>
        </div>
        <p class="text-xs text-muted">
          Ausstellen vergibt die Nummer und speichert das PDF so, wie es verschickt wird. Danach lässt sich das Dokument nicht mehr ändern.
        </p>
      </form>
    </UCard>

    <template v-else>
      <div class="grid gap-4 lg:grid-cols-3">
        <UCard class="lg:col-span-2">
          <p class="text-sm">
            {{ doc.customerName }} · vom {{ day(doc.issueDate) }}
            <span v-if="kind === 'quote'"> · gültig bis {{ day(doc.validUntil) }}</span>
            <span v-else-if="doc.deliveryDate"> · Leistung bis {{ day(doc.deliveryDate) }}</span>
          </p>
          <ul class="mt-3 divide-y divide-default text-sm">
            <li v-for="(l, i) in doc.lines" :key="i" class="py-2">
              <strong>{{ l.name }}</strong>
              <p v-if="l.description" class="whitespace-pre-line text-muted">
                {{ l.description }}
              </p>
              <p class="text-xs text-muted">
                {{ quantity(l.quantityMilli) }} {{ UNITS[l.unit] }} × {{ euro(l.unitPriceCents) }}<span v-if="l.discountBp > 0"> · {{ percentText(l.discountBp) }} % Rabatt<template v-if="l.discountReason"> ({{ l.discountReason }})</template></span>
              </p>
            </li>
          </ul>
          <p class="mt-2 text-right font-semibold text-highlighted">
            Gesamt {{ euro(doc.grossCents) }}
          </p>
        </UCard>
        <div class="space-y-4">
          <UCard>
            <div class="flex flex-wrap gap-2">
              <UButton :loading="fileBusy" color="neutral" variant="outline" icon="i-lucide-file-text" @click="openFile(`/api/erp/sales/${doc.id}/pdf`)">
                PDF ansehen
              </UButton>
              <UButton v-if="doc.termsDate" :loading="fileBusy" color="neutral" variant="outline" icon="i-lucide-scale" @click="openFile(`/api/erp/sales/${doc.id}/terms`)">
                AGB ansehen
              </UButton>
              <UButton v-if="doc.withdrawal" :loading="fileBusy" color="neutral" variant="outline" icon="i-lucide-undo-2" @click="openFile(`/api/erp/sales/${doc.id}/withdrawal`)">
                Widerrufsbelehrung ansehen
              </UButton>
            </div>
            <p class="mt-2 text-xs text-muted">
              {{ doc.termsDate ? `Die AGB (Stand: ${day(doc.termsDate)}) werden als eigene PDF mitgeschickt.` : 'Zu diesem Dokument gehören keine AGB.' }}
              <template v-if="doc.withdrawal">
                Als Privatkunde bekommt der Kunde auch die Widerrufsbelehrung.
              </template>
            </p>
            <form class="mt-3 space-y-2" @submit.prevent="send">
              <UInput v-model="sendTo" type="email" placeholder="kunde@example.org" class="w-full" aria-label="Empfänger" />
              <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'">
                Per E-Mail senden
              </UButton>
            </form>
          </UCard>
          <UCard v-if="signature || doc.status !== 'rejected'">
            <template v-if="signature">
              <p class="text-sm">
                Unterschrieben von {{ signature.signerName }}, {{ time(signature.signedAt) }}
              </p>
              <UButton class="mt-2" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="openFile(`/api/erp/signatures/${signature.id}/file?part=signed`)">
                Unterschriebenes PDF
              </UButton>
              <p v-if="signature.withdrawal" class="mt-2 text-xs text-muted">
                {{ signature.earlyStart ? 'Der Kunde hat den Beginn vor Ablauf der Widerrufsfrist verlangt.' : 'Der Kunde hat keinen Beginn vor Ablauf der Widerrufsfrist (14 Tage) verlangt.' }}
              </p>
            </template>
            <UButton v-else icon="i-lucide-signature" color="neutral" variant="outline" :loading="busy === 'sign'" @click="signOnSite">
              Vor Ort unterschreiben lassen
            </UButton>
          </UCard>
          <UCard>
            <div class="flex flex-wrap gap-2">
              <template v-if="kind === 'quote' && doc.invoiceId === null">
                <UButton v-if="doc.status !== 'accepted'" size="sm" color="success" variant="outline" :loading="busy === 'decide-accepted'" @click="decide('accepted')">
                  Angenommen
                </UButton>
                <UButton v-if="doc.status !== 'rejected'" size="sm" color="error" variant="outline" :loading="busy === 'decide-rejected'" @click="decide('rejected')">
                  Abgelehnt
                </UButton>
                <UButton v-if="doc.status !== 'sent'" size="sm" color="neutral" variant="ghost" :loading="busy === 'decide-sent'" @click="decide('sent')">
                  Wieder offen
                </UButton>
              </template>
              <UButton v-if="kind === 'quote' && doc.orderId === null && doc.status !== 'rejected'" size="sm" :loading="busy === 'order'" @click="toOrder">
                Auftragsbestätigung erstellen
              </UButton>
              <UButton v-if="doc.orderId !== null" size="sm" color="neutral" variant="outline" :to="`/erp/sales-document?id=${doc.orderId}`">
                Zur Auftragsbestätigung
              </UButton>
              <UButton v-if="doc.invoiceId === null && doc.status !== 'rejected'" size="sm" :loading="busy === 'invoice'" @click="toInvoice">
                Rechnung erstellen
              </UButton>
              <UButton v-else-if="doc.invoiceId !== null" size="sm" color="neutral" variant="outline" :to="`/erp/invoice?id=${doc.invoiceId}`">
                Zur Rechnung {{ doc.invoiceNumber ?? '(Entwurf)' }}
              </UButton>
            </div>
          </UCard>
        </div>
      </div>
    </template>
  </div>
</template>
