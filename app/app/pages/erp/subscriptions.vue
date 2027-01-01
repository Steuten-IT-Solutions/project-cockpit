<script setup lang="ts">
import { day, euro, type Line, lineFromForm, type LineForm, lineToForm, period, SUBSCRIPTION_INTERVALS, totals } from '#shared/lib/erp'
import { appText, contractState, parseVariable } from '#shared/lib/maintenance'
import type { CatalogItem, Choice, Customer, Subscription } from '#shared/types/erp'

// Recurring invoices: on each date the cockpit writes a draft for the period starting
// then. You check and finalize the draft as usual. A recurring invoice can be the
// maintenance contract of a company app: the cockpit then lists the app in KOMPANIE_WARTUNG
// (template repository) and tells the app when maintenance renews or ends.
useHead({ title: 'Wiederkehrende Rechnungen · Cockpit' })
interface Page {
  subscriptions: Subscription[]
  customers: (Choice & { projectId: number | null })[]
  projects: Choice[]
  catalog: CatalogItem[]
  smallBusiness: boolean
  today: string
  variable: { value: string | null, syncedAt: string | null, error: string | null, checkedAt: string } | null
  variableSync: boolean
}
const { data, refresh } = await useFetch<Page>('/api/erp/subscriptions')
const { busy, run } = useAction()
const { time } = useFormat()

const NONE = 'none'
const empty = () => ({ customerId: '', projectId: NONE, name: '', intervalMonths: 1, nextDate: data.value?.today ?? '', endDate: '', note: '', active: true, maintenance: false, renews: true, free: false, lines: [] as LineForm[] })
const form = reactive(empty())
const editId = ref<number | null>(null)
const error = ref<string | null>(null)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
/** A customer just created in the select: added to the choices (without reloading the form) and chosen. */
function customerCreated(c: Customer) {
  if (data.value) data.value = { ...data.value, customers: [c, ...data.value.customers] }
  form.customerId = String(c.id)
}
const projectItems = computed(() => [{ value: NONE, label: '– kein Projekt –' }, ...(data.value?.projects ?? []).map(p => ({ value: String(p.id), label: p.name }))])
const intervalItems = Object.entries(SUBSCRIPTION_INTERVALS).map(([value, label]) => ({ value: Number(value), label }))
const nextPeriod = computed(() => (form.nextDate ? period(form.nextDate, form.intervalMonths) : null))

// An article with a rhythm (e.g. "Wartung jährlich") sets the interval.
function picked(item: CatalogItem) {
  if (item.intervalMonths !== null) form.intervalMonths = item.intervalMonths
}

// What the company app will show, computed with the same rule as the server.
const formLines = computed(() => form.lines
  .map((l, i) => lineFromForm(l, i + 1, data.value?.smallBusiness ?? true))
  .filter((l): l is Line => typeof l !== 'string'))
const preview = computed(() => (form.maintenance && form.nextDate
  ? appText(contractState({ active: form.active, renews: form.renews, free: form.free, intervalMonths: form.intervalMonths, nextDate: form.nextDate, endDate: form.endDate || null, lines: formLines.value }))
  : null))
const listed = computed(() => parseVariable(data.value?.variable?.value ?? ''))

const body = () => ({ ...form, projectId: form.projectId === NONE ? '' : form.projectId })
// A recurring invoice being edited saves itself shortly after each change; a new one has the
// "Anlegen" button. The server answers with a note if the maintenance list in GitHub had to
// change or could not be changed; only that is shown, not every "gespeichert".
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    const result = await cockpitSend<{ message: string }>('PUT', `/api/erp/subscriptions/${editId.value}`, body())
    if (result.message.includes('Wartungsliste')) useNotice().ok(result.message)
  },
  saved: refresh,
  enabled: () => editId.value !== null,
})

async function edit(s: Subscription) {
  // Save the one open so far before showing another.
  if (!await auto.flush()) return
  Object.assign(form, {
    customerId: String(s.customerId), projectId: s.projectId !== null ? String(s.projectId) : NONE, name: s.name, intervalMonths: s.intervalMonths,
    nextDate: s.nextDate, endDate: s.endDate ?? '', note: s.note ?? '', active: s.active, maintenance: s.maintenance, renews: s.renews, free: s.free,
    lines: s.lines.map(lineToForm),
  })
  editId.value = s.id
  error.value = null
  auto.reset()
  document.getElementById('subscription-form')?.scrollIntoView({ behavior: 'smooth' })
}
// The global search links here with ?edit=<id>.
useEditFromQuery(() => data.value?.subscriptions, edit)

function reset() {
  Object.assign(form, empty())
  editId.value = null
  error.value = null
  auto.reset()
}
/** "Fertig": saves what is still open and goes back to a new one. */
async function done() {
  if (await auto.flush()) reset()
}
async function create() {
  if (editId.value !== null) {
    await auto.flush()
    return
  }
  error.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ message: string }>('POST', '/api/erp/subscriptions', body())
    useNotice().ok(result.message)
    reset()
    await refresh()
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
async function bill(s: Subscription) {
  const result = await run(`bill-${s.id}`, () => cockpitPost<{ invoiceId: number, message: string }>(`/api/erp/subscriptions/${s.id}/bill`))
  if (result !== null) await navigateTo(`/erp/invoice?id=${result.invoiceId}`)
}
async function remove(s: Subscription) {
  if (await run(`delete-${s.id}`, () => cockpitSend('DELETE', `/api/erp/subscriptions/${s.id}`)) !== null) {
    if (editId.value === s.id) reset()
    await refresh()
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Wiederkehrende Rechnungen
    </PageTitle>
    <UCard>
      <p v-if="data.subscriptions.length === 0" class="text-sm text-muted">
        Noch keine, z. B. ein monatlicher Wartungsvertrag.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="s in data.subscriptions" :key="s.id" class="flex flex-wrap items-start justify-between gap-2 py-2">
          <div class="text-sm" :class="s.active ? '' : 'opacity-60'">
            <strong>{{ s.name }}</strong> · {{ s.customerName }}
            <UBadge v-if="s.maintenance" color="neutral" variant="subtle" label="Wartung" class="ml-1" />
            <UBadge v-if="s.free" color="neutral" variant="subtle" label="kostenlos" class="ml-1" />
            <p v-if="s.free" class="text-xs text-muted">
              Kostenlos und unbefristet, es entstehen keine Rechnungen.
            </p>
            <p v-else class="text-xs text-muted">
              {{ SUBSCRIPTION_INTERVALS[s.intervalMonths] }} {{ euro(totals(s.lines).gross) }}
              · <template v-if="s.active">
                nächste Rechnung {{ day(s.nextDate) }}
              </template><template v-else>
                pausiert oder beendet
              </template><span v-if="s.endDate"> · bis {{ day(s.endDate) }}</span>
            </p>
            <p v-if="s.maintenance" class="text-xs text-muted">
              In der App: {{ appText(contractState(s)) }}
            </p>
          </div>
          <div class="flex gap-2">
            <UButton size="xs" color="neutral" variant="outline" :disabled="!s.active || s.free" :loading="busy === `bill-${s.id}`" @click="bill(s)">
              Jetzt abrechnen
            </UButton>
            <UButton size="xs" color="neutral" variant="outline" @click="edit(s)">
              Bearbeiten
            </UButton>
            <UButton size="xs" color="neutral" variant="ghost" :loading="busy === `delete-${s.id}`" @click="remove(s)">
              Löschen
            </UButton>
          </div>
        </li>
      </ul>
    </UCard>

    <UCard v-if="data.variableSync && (data.variable || data.subscriptions.some(s => s.maintenance))">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Wartungsliste in GitHub
        </h2>
      </template>
      <p class="text-sm text-muted">
        Nur Kompanie-Apps in dieser Liste (Variable KOMPANIE_WARTUNG im Kern-Repo) bekommen neue Versionen, solange ihr Datum nicht vorbei ist.
        Das Cockpit trägt jeden Wartungsvertrag hier ein; Zeilen ohne Vertrag im ERP bleiben, wie sie sind.
        Eine Kompanie-App, die in der Liste fehlt, bekommt keine Updates mehr.
      </p>
      <UAlert v-if="data.variable?.error" color="error" variant="subtle" :title="data.variable.error" class="mt-3" role="alert" />
      <ul v-if="listed.length > 0" class="mt-3 text-sm">
        <li v-for="entry in listed" :key="entry.repo">
          {{ entry.repo }} · {{ entry.until === 'unbefristet' ? 'unbefristet' : day(entry.until) }}
        </li>
      </ul>
      <p v-else class="mt-3 text-sm text-muted">
        Noch nicht geschrieben.
      </p>
      <p v-if="data.variable?.syncedAt" class="mt-2 text-xs text-muted">
        Zuletzt abgeglichen {{ time(data.variable.syncedAt) }}
      </p>
    </UCard>

    <UCard id="subscription-form">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ editId !== null ? 'Bearbeiten' : 'Neu anlegen' }}
        </h2>
      </template>
      <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mb-4" role="alert" />
      <form class="space-y-4" @submit.prevent="create">
        <div class="grid gap-3 md:grid-cols-3">
          <UFormField label="Name" required>
            <UInput v-model="form.name" :maxlength="100" placeholder="Wartungsvertrag" class="w-full" />
          </UFormField>
          <UFormField label="Kunde" required>
            <CustomerPicker v-model="form.customerId" :items="customerItems" @created="customerCreated" />
          </UFormField>
          <UFormField label="Projekt" hint="optional">
            <USelect v-model="form.projectId" :items="projectItems" class="w-full" />
          </UFormField>
          <UFormField label="Intervall">
            <USelect v-model="form.intervalMonths" :items="intervalItems" class="w-full" />
          </UFormField>
          <UFormField label="Nächste Rechnung am" required :help="nextPeriod ? `Zeitraum ${day(nextPeriod.from)} – ${day(nextPeriod.to)}` : undefined">
            <UInput v-model="form.nextDate" type="date" class="w-full" />
          </UFormField>
          <UFormField label="Endet am" hint="optional">
            <UInput v-model="form.endDate" type="date" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Hinweis auf jeder Rechnung" hint="optional; der Leistungszeitraum steht automatisch darauf">
          <UTextarea v-model="form.note" :rows="2" :maxlength="2000" autoresize class="w-full" />
        </UFormField>
        <USwitch v-model="form.active" label="Aktiv" />
        <USwitch v-model="form.maintenance" label="Wartungsvertrag einer Kompanie-App" description="Projekt = Repo der Kompanie-App. Hat sie keines, den Vertrag unter „Update-Schlüssel“ auswählen. Die App zeigt ihren Admins Verlängerung oder Ablauf, und nur mit laufender Wartung bekommt sie neue Versionen." />
        <template v-if="form.maintenance">
          <USwitch v-model="form.free" label="Kostenlos und unbefristet" description="Es entstehen keine Rechnungen, und die App bekommt ohne Ende neue Versionen. In der App steht „Ablauf Wartungsvertrag: unbefristet“." />
          <USwitch v-if="!form.free" v-model="form.renews" label="Verlängert sich automatisch" description="Aus: Es entstehen keine weiteren Rechnungen, und die Wartung endet mit dem zuletzt berechneten Zeitraum." />
          <p v-if="preview" class="text-sm">
            In der App: {{ preview }}
          </p>
        </template>
        <h3 class="font-medium text-highlighted">
          Positionen
        </h3>
        <ErpLines v-model="form.lines" :catalog="data.catalog" :small-business="data.smallBusiness" :customer-id="form.customerId" :customers="data.customers" :day="form.nextDate" @picked="picked" />
        <UButton v-if="editId === null" type="submit" :loading="busy === 'save'">
          Anlegen
        </UButton>
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <AutoSaveStatus :auto="auto" />
          <UButton color="neutral" variant="outline" @click="done">
            Fertig
          </UButton>
        </div>
      </form>
    </UCard>
  </div>
</template>
